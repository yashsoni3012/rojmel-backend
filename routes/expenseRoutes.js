const express = require('express');
const router = express.Router();
const {
  getExpenses,
  getExpenseById,
  createExpense,
  updateExpense,
  deleteExpense,
  getExpenseStats,
} = require('../controllers/expenseController');
const { protect } = require('../middleware/authMiddleware');

// Protect all expense routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/expenses/stats/summary
router.get('/stats/summary', getExpenseStats);

// /api/expenses
router.route('/')
  .get(getExpenses)
  .post(createExpense);

// /api/expenses/:id
router.route('/:id')
  .get(getExpenseById)
  .patch(updateExpense)
  .put(updateExpense)
  .delete(deleteExpense);

module.exports = router;

