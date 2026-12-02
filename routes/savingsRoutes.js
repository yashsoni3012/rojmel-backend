const express = require('express');
const router = express.Router();
const {
  getSavings,
  getSavingsById,
  createSavings,
  updateSavings,
  deleteSavings,
  getSavingsStats,
} = require('../controllers/savingsController');
const { protect, requireActiveSubscription } = require('../middleware/authMiddleware');

// Protect all savings routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/savings/stats/summary
router.get('/stats/summary', getSavingsStats);

// /api/savings
router.route('/')
  .get(getSavings)
  .post(requireActiveSubscription, createSavings);

// /api/savings/:id
router.route('/:id')
  .get(getSavingsById)
  .patch(requireActiveSubscription, updateSavings)
  .put(requireActiveSubscription, updateSavings)
  .delete(requireActiveSubscription, deleteSavings);

module.exports = router;
