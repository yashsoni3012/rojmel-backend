const express = require('express');
const router = express.Router();
const {
  getIncomes,
  getIncomeById,
  createIncome,
  updateIncome,
  deleteIncome,
  getIncomeStats,
} = require('../controllers/incomeController');
const { protect, requireActiveSubscription } = require('../middleware/authMiddleware');

// Protect all income routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/incomes/stats/summary
router.get('/stats/summary', getIncomeStats);

// /api/incomes
router.route('/')
  .get(getIncomes)
  .post(requireActiveSubscription, createIncome);

// /api/incomes/:id
router.route('/:id')
  .get(getIncomeById)
  .patch(requireActiveSubscription, updateIncome)
  .put(requireActiveSubscription, updateIncome)
  .delete(requireActiveSubscription, deleteIncome);

module.exports = router;

