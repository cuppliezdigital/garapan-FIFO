const express = require('express');
const router = express.Router();
const ptoController = require('../controllers/ptoController');
const { authMiddleware, requireRole } = require('../middleware/auth');

router.post('/query', authMiddleware, ptoController.queryOrders);
router.post('/bulk-check', authMiddleware, ptoController.bulkCheckOrders);
router.get('/detail/:id', authMiddleware, ptoController.getOrderDetail);
router.get('/config', authMiddleware, ptoController.getConfig);
router.post('/config', authMiddleware, ptoController.saveConfig);
router.post('/import', authMiddleware, ptoController.importOrders);
router.post('/sync', authMiddleware, ptoController.triggerSync);
router.get('/sync-status', authMiddleware, ptoController.getSyncStatus);

module.exports = router;

