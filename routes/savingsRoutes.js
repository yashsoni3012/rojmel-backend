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
const { protect } = require('../middleware/authMiddleware');

// Protect all savings routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/savings/stats/summary
router.get('/stats/summary', getSavingsStats);

// /api/savings
router.route('/')
  .get(getSavings)
  .post(createSavings);

// /api/savings/:id
router.route('/:id')
  .get(getSavingsById)
  .patch(updateSavings)
  .put(updateSavings)
  .delete(deleteSavings);

module.exports = router;
