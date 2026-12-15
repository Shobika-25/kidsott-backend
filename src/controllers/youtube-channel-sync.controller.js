const syncService = require('../services/youtube-channel-sync.service');
const { schedulerAuthorized } = require('../services/youtube-sync-policy.service');
let schedulerRunning = false;
let lastSchedulerRun = 0;

async function scheduler(req, res) {
  if (!schedulerAuthorized(req.headers.authorization, process.env.YOUTUBE_SYNC_SCHEDULER_SECRET)) {
    return res.status(401).json({ success: false, message: 'Unauthorized scheduler request.' });
  }
  if (schedulerRunning || Date.now() - lastSchedulerRun < 60000) {
    return res.status(429).json({ success: false, message: 'Scheduler is busy or was triggered recently.' });
  }
  schedulerRunning = true;
  lastSchedulerRun = Date.now();
  try { return res.json({ success: true, result: await syncService.runDueChannels() }); }
  catch (error) { return sendError(res, error); }
  finally { schedulerRunning = false; }
}

async function publishing(req, res) {
  try {
    await syncService.setPublishingMode(req.params.id, req.body?.mode, req.user.id, req.body?.confirmed);
    return res.json({ success: true });
  } catch (error) { return sendError(res, error); }
}

async function repair(req, res) {
  try { return res.json({ success: true, result: await syncService.syncChannel(req.params.id, { repair: true }) }); }
  catch (error) { return sendError(res, error); }
}

function sendError(res, error) {
  const status = error.statusCode || 500;
  return res.status(status).json({
    success: false,
    message: status >= 500 ? 'YouTube channel sync request failed.' : error.message,
  });
}

async function listChannels(_req, res) {
  try {
    const channels = await syncService.listChannels();
    return res.json({ success: true, channels });
  } catch (error) {
    return sendError(res, error);
  }
}

async function addChannel(req, res) {
  try {
    const channel = await syncService.addChannel(req.body || {});
    return res.status(201).json({ success: true, channel });
  } catch (error) {
    return sendError(res, error);
  }
}

async function disableChannel(req, res) {
  try {
    await syncService.setChannelEnabled(req.params.id, false);
    return res.json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
}

async function enableChannel(req, res) {
  try {
    await syncService.setChannelEnabled(req.params.id, true);
    return res.json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
}

async function syncChannel(req, res) {
  try {
    const result = await syncService.syncChannel(req.params.id);
    return res.json({ success: true, result });
  } catch (error) {
    return sendError(res, error);
  }
}

module.exports = { listChannels, addChannel, enableChannel, disableChannel, syncChannel, scheduler, publishing, repair };