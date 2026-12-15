const express = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/admin.middleware');
const controller = require('../controllers/youtube-channel-sync.controller');

const router = express.Router();
router.post('/scheduler', controller.scheduler);
router.use(authenticate, requireAdmin);
router.patch('/:id/publishing', controller.publishing);
router.post('/:id/repair', controller.repair);
router.get('/', controller.listChannels);
router.post('/', controller.addChannel);
router.patch('/:id/enable', controller.enableChannel);
router.post('/:id/sync', controller.syncChannel);
router.delete('/:id', controller.disableChannel);

module.exports = router;