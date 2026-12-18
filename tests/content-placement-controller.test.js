"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dbPath = require.resolve("../src/config/db");
const original = require.cache[dbPath];
let queries = [];
let assigned = true;
let schemaPresent = true;
let videoPresent = true;
let reelPublished = true;
let failWrite = false;
let poolQueries = [];
const connection = {
  async beginTransaction() {},
  async rollback() { queries.push("rollback"); },
  async commit() { queries.push("commit"); },
  release() { queries.push("release"); },
  async query(sql, values) {
    queries.push({ sql, values });
    if (sql.startsWith("SELECT id FROM videos")) return [videoPresent ? [{ id: 12 }] : []];
    if (sql.startsWith("SELECT id, status")) return [assigned ? [{ id: 3, status: reelPublished ? "published" : "draft", is_active: 1 }] : []];
    if (sql.startsWith("UPDATE") && failWrite) throw new Error("simulated write failure");
    return [{ affectedRows: 1 }];
  },
};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  async query(sql) {
    poolQueries.push(sql);
    if (sql.includes("information_schema.COLUMNS")) return [schemaPresent ? [{ COLUMN_NAME: "content_placement" }] : []];
    return [[{ id: 12, title: "Tamil video", contentPlacement: "both", reelId: 3, reelStatus: "published" }]];
  },
  async getConnection() { return connection; },
} };
const controller = require("../src/controllers/content-placement.controller");
if (original) require.cache[dbPath] = original;
else delete require.cache[dbPath];

test("assignment inventory is disabled safely and returns persisted placement with Reel identity", async () => {
  const previous = process.env.ENABLE_CONTENT_PLACEMENT;
  const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
  try {
    poolQueries = [];
    process.env.ENABLE_CONTENT_PLACEMENT = "false";
    let res = response();
    await controller.list({}, res, error => { throw error; });
    assert.equal(res.body.code, "PLACEMENT_DISABLED");
    assert.deepEqual(poolQueries, []);
    process.env.ENABLE_CONTENT_PLACEMENT = "true";
    res = response();
    await controller.list({}, res, error => { throw error; });
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.videos[0], { id: 12, title: "Tamil video", contentPlacement: "both", reelId: 3, reelStatus: "published" });
    assert.match(poolQueries[1], /LEFT JOIN reels/);
    assert.ok(poolQueries.every(sql => !/^(UPDATE|INSERT|DELETE)/.test(sql)));
  } finally {
    if (previous === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
    else process.env.ENABLE_CONTENT_PLACEMENT = previous;
  }
});

async function update(value, confirm = false) {
  queries = [];
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await controller.update({ params: { id: "12" }, body: { contentPlacement: value, confirmCatalogRemoval: confirm } }, response, error => { throw error; });
  return response;
}

test("invalid video identifiers never start a placement transaction", async () => {
  for (const id of ["0", "-1", "12abc", "1 OR 1=1", "", "1.5"]) {
    queries = [];
    const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await controller.update({ params: { id }, body: { contentPlacement: "regular" } }, res, error => { throw error; });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "PLACEMENT_INVALID");
    assert.deepEqual(queries, []);
  }
});

test("inventory refuses an unmigrated database without querying placement data", async () => {
  const previous = process.env.ENABLE_CONTENT_PLACEMENT;
  process.env.ENABLE_CONTENT_PLACEMENT = "true";
  schemaPresent = false;
  poolQueries = [];
  try {
    const res = { status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await controller.list({}, res, error => { throw error; });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, "PLACEMENT_SCHEMA_REQUIRED");
    assert.equal(poolQueries.length, 1);
    assert.match(poolQueries[0], /information_schema/);
  } finally {
    schemaPresent = true;
    if (previous === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
    else process.env.ENABLE_CONTENT_PLACEMENT = previous;
  }
});

test("invalid placement is rejected before database access", async () => {
  for (const value of [undefined, null, "youtube", "", "REELS", "regular; DROP TABLE videos"]) {
    const result = await update(value);
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.code, "PLACEMENT_INVALID");
    assert.equal(queries.length, 0);
  }
});

test("placement update preserves publication and requires explicit catalog removal", async () => {
  const previous = process.env.ENABLE_CONTENT_PLACEMENT;
  process.env.ENABLE_CONTENT_PLACEMENT = "true";
  try {
    let result = await update("reels");
    assert.equal(result.statusCode, 422);
    assert.equal(result.body.code, "CATALOG_REMOVAL_CONFIRMATION_REQUIRED");
    assert.ok(!queries.some(q => q.sql?.startsWith("UPDATE")));
    for (const mode of ["regular", "both", "reels"]) {
      result = await update(mode, true);
      assert.equal(result.body.success, true);
      const write = queries.find(q => q.sql?.startsWith("UPDATE"));
      assert.equal(write.sql, "UPDATE videos SET content_placement = ? WHERE id = ?");
      assert.deepEqual(write.values, [mode, "12"]);
      assert.ok(queries.includes("commit"));
      assert.equal(queries.at(-1), "release");
    }
    assigned = false;
    result = await update("reels", true);
    assert.equal(result.statusCode, 409);
    assert.ok(!queries.some(q => q.sql?.startsWith("UPDATE")));
    process.env.ENABLE_CONTENT_PLACEMENT = "false";
    result = await update("regular");
    assert.equal(result.body.code, "PLACEMENT_DISABLED");
    assert.equal(queries.length, 0);
  } finally {
    assigned = true;
    if (previous === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
    else process.env.ENABLE_CONTENT_PLACEMENT = previous;
  }
});

test("placement management fails safely before migration and never hides a draft-only assignment", async () => {
  const previous = process.env.ENABLE_CONTENT_PLACEMENT;
  process.env.ENABLE_CONTENT_PLACEMENT = "true";
  try {
    schemaPresent = false;
    let result = await update("regular");
    assert.equal(result.statusCode, 503);
    assert.equal(result.body.code, "PLACEMENT_SCHEMA_REQUIRED");
    assert.equal(queries.length, 0);
    schemaPresent = true;
    videoPresent = false;
    result = await update("regular");
    assert.equal(result.statusCode, 404);
    assert.ok(queries.includes("rollback"));
    assert.equal(queries.at(-1), "release");
    videoPresent = true;
    reelPublished = false;
    result = await update("reels", true);
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.code, "REEL_ASSIGNMENT_REQUIRED");
    assert.ok(!queries.some(q => q.sql?.startsWith("UPDATE")));
    assert.equal(queries.at(-1), "release");
    result = await update("both");
    assert.equal(result.body.success, true);
    failWrite = true;
    await assert.rejects(update("regular"), /simulated write failure/);
    assert.ok(queries.includes("rollback"));
    assert.ok(!queries.includes("commit"));
    assert.equal(queries.at(-1), "release");
  } finally {
    schemaPresent = videoPresent = reelPublished = true;
    failWrite = false;
    if (previous === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
    else process.env.ENABLE_CONTENT_PLACEMENT = previous;
  }
});