const Expense = require('../models/Expense');
const Category = require('../models/Category');
const { parseDate, resolveCategory } = require('../utils/dateAndCategoryHelper');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getScopeFilter, getAuthUserId } = require('../utils/authHelper');

// @desc    Get all expense entries with filters & pagination
// @route   GET /api/expenses
// @access  Public / Protected
const getExpenses = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      category,
      paymentMode,
      search,
      page = 1,
      limit = 20,
      item_per_page,
      sortBy = '_id',
      order = 'desc',
    } = req.query;

    const userFilter = getScopeFilter(req);
    const filter = { ...userFilter };

    // Date range filter (supports DD-MM-YYYY, YYYY-MM-DD, etc.)
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) {
        filter.date.$gte = parseDate(startDate);
      }
      if (endDate) {
        const end = parseDate(endDate);
        end.setHours(23, 59, 59, 999);
        filter.date.$lte = end;
      }
    }

    // Category filter (handles category ID number, string ID, or category name)
    if (category) {
      const resolvedCatId = await resolveCategory(category, 'expense', getAuthUserId(req));
      if (resolvedCatId) {
        filter.category = resolvedCatId;
      }
    }

    // Payment mode filter
    if (paymentMode) {
      filter.paymentMode = paymentMode;
    }

    // Text search on title, notes, or note
    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { notes: { $regex: search, $options: 'i' } },
      ];
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 15);

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortField = sortBy === 'id' ? '_id' : sortBy;

    // Fetch expenses: last posted data first (descending by default)
    const [expenses, totalItems, totalAmountAgg] = await Promise.all([
      Expense.find(filter)
        .populate('category', 'name')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Expense.countDocuments(filter),
      Expense.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    const totalExpenses = totalAmountAgg.length > 0 ? totalAmountAgg[0].total : 0;
    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      totalExpenses,
      ...pagInfo,
      data: expenses,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch expense entries',
      error: error.message,
    });
  }
};

// @desc    Get single expense by ID
// @route   GET /api/expenses/:id
// @access  Public / Protected
const getExpenseById = async (req, res) => {
  try {
    const expenseId = Number(req.params.id);
    if (isNaN(expenseId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid expense ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const expense = await Expense.findOne({ _id: expenseId, ...userFilter }).populate('category', 'name');

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense entry not found',
      });
    }

    res.status(200).json({
      success: true,
      data: expense,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch expense entry',
      error: error.message,
    });
  }
};

// @desc    Create a new expense entry
// @route   POST /api/expenses
// @access  Public / Protected
const createExpense = async (req, res) => {
  try {
    const { title, amount, category, date, paymentMode, notes, note, description } = req.body || {};

    if (amount === undefined || amount === null || String(amount).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Amount is required',
      });
    }

    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount < 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a valid positive number',
      });
    }

    if (!category) {
      return res.status(400).json({
        success: false,
        message: 'Category is required',
      });
    }

    const userId = getAuthUserId(req);

    // Resolves whether frontend passes numeric ID, string ID, name ("Food"), or object
    const categoryId = await resolveCategory(category, 'expense', userId);
    if (!categoryId) {
      return res.status(404).json({
        success: false,
        message: 'Specified category does not exist',
      });
    }

    const expense = await Expense.create({
      userId,
      title: title || notes || note || description || '',
      amount: numAmount,
      category: categoryId,
      date: parseDate(date),
      paymentMode: paymentMode || 'Cash',
      notes: notes || note || description || '',
    });

    const populatedExpense = await expense.populate('category', 'name');

    res.status(201).json({
      success: true,
      message: 'Expense entry recorded successfully',
      data: populatedExpense,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to record expense',
      error: error.message,
    });
  }
};

// @desc    Update expense entry (PATCH)
// @route   PATCH /api/expenses/:id
// @access  Public / Protected
const updateExpense = async (req, res) => {
  try {
    const expenseId = Number(req.params.id);
    if (isNaN(expenseId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid expense ID. Must be a number.',
      });
    }

    const { title, amount, category, date, paymentMode, notes, note, description } = req.body || {};

    const userFilter = getScopeFilter(req);
    const expense = await Expense.findOne({ _id: expenseId, ...userFilter });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense entry not found',
      });
    }

    if (category !== undefined) {
      const categoryId = await resolveCategory(category, 'expense', getAuthUserId(req));
      if (!categoryId) {
        return res.status(404).json({
          success: false,
          message: 'Specified category does not exist',
        });
      }
      expense.category = categoryId;
    }

    if (title !== undefined || notes !== undefined || note !== undefined || description !== undefined) {
      expense.title = title || notes || note || description || expense.title;
      expense.notes = notes || note || description || expense.notes;
    }
    if (amount !== undefined) expense.amount = Number(amount);
    if (date !== undefined) expense.date = parseDate(date);
    if (paymentMode !== undefined) expense.paymentMode = paymentMode;

    const updatedExpense = await expense.save();
    const populatedExpense = await updatedExpense.populate('category', 'name');

    res.status(200).json({
      success: true,
      message: 'Expense entry updated successfully',
      data: populatedExpense,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update expense entry',
      error: error.message,
    });
  }
};

// @desc    Delete expense entry
// @route   DELETE /api/expenses/:id
// @access  Public / Protected
const deleteExpense = async (req, res) => {
  try {
    const expenseId = Number(req.params.id);
    if (isNaN(expenseId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid expense ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const expense = await Expense.findOneAndDelete({ _id: expenseId, ...userFilter });

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: 'Expense entry not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Expense entry deleted successfully',
      data: { id: expenseId },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete expense entry',
      error: error.message,
    });
  }
};

// @desc    Get summary / statistics of expenses
// @route   GET /api/expenses/stats/summary
// @access  Public / Protected
const getExpenseStats = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const userFilter = getScopeFilter(req);
    const match = { ...userFilter };

    if (startDate || endDate) {
      match.date = {};
      if (startDate) match.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        match.date.$lte = end;
      }
    }

    const categoryStats = await Expense.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$category',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
      {
        $lookup: {
          from: 'categories',
          localField: '_id',
          foreignField: '_id',
          as: 'categoryDetails',
        },
      },
      { $unwind: '$categoryDetails' },
      {
        $project: {
          _id: 1,
          categoryName: '$categoryDetails.name',
          totalAmount: 1,
          count: 1,
        },
      },
      { $sort: { totalAmount: -1 } },
    ]);

    const totalExpenses = categoryStats.reduce((sum, item) => sum + item.totalAmount, 0);

    res.status(200).json({
      success: true,
      totalExpenses,
      dailyAverage: Math.round((totalExpenses / 30) * 100) / 100,
      byCategory: categoryStats,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get expense statistics',
      error: error.message,
    });
  }
};

module.exports = {
  getExpenses,
  getExpenseById,
  createExpense,
  updateExpense,
  deleteExpense,
  getExpenseStats,
};
