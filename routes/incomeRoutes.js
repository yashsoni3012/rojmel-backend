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
const { protect } = require('../middleware/authMiddleware');

// Protect all income routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/incomes/stats/summary
router.get('/stats/summary', getIncomeStats);

// /api/incomes
router.route('/')
  .get(getIncomes)
  .post(createIncome);

// /api/incomes/:id
router.route('/:id')
  .get(getIncomeById)
  .patch(updateIncome)
  .put(updateIncome)
  .delete(deleteIncome);

module.exports = router;

