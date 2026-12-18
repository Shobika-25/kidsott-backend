"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

test("placement saves require confirmation and a live Reel before catalog removal", async () => {
  const path = require.resolve("../src/config/db");
  const handlerPath = require.resolve("../src/controllers/content-placement.controller");
  const saved = require.cache[path];
  const flag = process.env.ENABLE_CONTENT_PLACEMENT;
  const calls = [];
  let reels = [{ id: 4, status: "published", is_active: 1 }];
  const connection = {
    beginTransaction: async () => calls.push("begin"),
    rollback: async () => calls.push("rollback"),
    commit: async () => calls.push("commit"),
    release: () => calls.push("release"),
    query: async (sql, params) => {
      if (sql.startsWith("SELECT id FROM videos")) return [[{ id: 613 }]];
      if (sql.startsWith("SELECT id, status")) return [reels];
      if (sql.startsWith("UPDATE reels SET requested_content_placement = NULL")) {
        assert.deepEqual(params, ["613"]);
        calls.push("clear-pending-placement");
        return [{ affectedRows: 1 }];
      }
      assert.match(sql, /^UPDATE videos SET content_placement = \?/);
      calls.push(["update", ...params]);
      return [{ affectedRows: 1 }];
    },
  };
  require.cache[path] = { id: path, filename: path, loaded: true, exports: {
    query: async () => [[{ COLUMN_NAME: "content_placement" }]],
    getConnection: async () => connection,
  } };
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  async function update(value, confirm) {
    calls.length = 0;
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler.update({ params: { id: "613" }, body: { contentPlacement: value, confirmCatalogRemoval: confirm } }, res, error => { throw error; });
    return res;
  }
  try {
    process.env.ENABLE_CONTENT_PLACEMENT = "true";
    for (const value of ["regular", "both"]) {
      assert.equal((await update(value)).statusCode, 200);
      assert.deepEqual(calls.find(Array.isArray), ["update", value, "613"]);
      assert.ok(calls.includes("commit"));
      assert.ok(calls.includes("clear-pending-placement"));
      assert.ok(calls.includes("release"));
    }
    assert.equal((await update("reels")).body.code, "CATALOG_REMOVAL_CONFIRMATION_REQUIRED");
    assert.ok(!calls.includes("commit"));
    assert.equal((await update("reels", true)).statusCode, 200);
    reels = [{ id: 4, status: "draft", is_active: 1 }];
    assert.equal((await update("reels", true)).body.code, "REEL_ASSIGNMENT_REQUIRED");
    assert.ok(!calls.some(Array.isArray));
    reels = [];
    assert.equal((await update("both")).statusCode, 409);
    assert.equal((await update("invalid")).statusCode, 400);
    process.env.ENABLE_CONTENT_PLACEMENT = "false";
    assert.equal((await update("regular")).body.code, "PLACEMENT_DISABLED");
    assert.deepEqual(calls, []);
  } finally {
    if (flag === undefined) delete process.env.ENABLE_CONTENT_PLACEMENT;
    else process.env.ENABLE_CONTENT_PLACEMENT = flag;
    delete require.cache[handlerPath];
    if (saved) require.cache[path] = saved;
    else delete require.cache[path];
  }
});