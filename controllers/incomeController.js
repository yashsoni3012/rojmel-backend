const Income = require('../models/Income');
const Category = require('../models/Category');
const { parseDate, resolveCategory } = require('../utils/dateAndCategoryHelper');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getScopeFilter, getAuthUserId } = require('../utils/authHelper');

// @desc    Get all income entries with filters & pagination
// @route   GET /api/incomes
// @access  Public / Protected
const getIncomes = async (req, res) => {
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
      const resolvedCatId = await resolveCategory(category, 'income', getAuthUserId(req));
      if (resolvedCatId) {
        filter.category = resolvedCatId;
      }
    }

    // Payment mode filter
    if (paymentMode) {
      filter.paymentMode = paymentMode;
    }

    // Text search on title or notes
    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { notes: { $regex: search, $options: 'i' } },
      ];
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortField = sortBy === 'id' ? '_id' : sortBy;

    // Fetch incomes: last posted data first (descending by default)
    const [incomes, totalItems, totalAmountAgg] = await Promise.all([
      Income.find(filter)
        .populate('category', 'name')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Income.countDocuments(filter),
      Income.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    const totalIncome = totalAmountAgg.length > 0 ? totalAmountAgg[0].total : 0;
    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      totalIncome,
      ...pagInfo,
      data: incomes,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch income entries',
      error: error.message,
    });
  }
};

// @desc    Get single income by ID
// @route   GET /api/incomes/:id
// @access  Public / Protected
const getIncomeById = async (req, res) => {
  try {
    const incomeId = Number(req.params.id);
    if (isNaN(incomeId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid income ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const income = await Income.findOne({ _id: incomeId, ...userFilter }).populate('category', 'name');

    if (!income) {
      return res.status(404).json({
        success: false,
        message: 'Income entry not found',
      });
    }

    res.status(200).json({
      success: true,
      data: income,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch income entry',
      error: error.message,
    });
  }
};

// @desc    Create a new income entry
// @route   POST /api/incomes
// @access  Public / Protected
const createIncome = async (req, res) => {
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

    // Resolves whether frontend passes numeric ID, string ID, name ("Salary"), or object
    const categoryId = await resolveCategory(category, 'income', userId, { requireActive: true });
    if (!categoryId) {
      return res.status(404).json({
        success: false,
        message: 'Specified category does not exist',
      });
    }

    const income = await Income.create({
      userId,
      title: title || notes || note || description || '',
      amount: numAmount,
      category: categoryId,
      date: parseDate(date),
      paymentMode: paymentMode || 'Cash',
      notes: notes || note || description || '',
    });

    const populatedIncome = await income.populate('category', 'name');

    res.status(201).json({
      success: true,
      message: 'Income entry recorded successfully',
      data: populatedIncome,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to record income',
      error: error.message,
    });
  }
};

// @desc    Update income entry (PATCH)
// @route   PATCH /api/incomes/:id
// @access  Public / Protected
const updateIncome = async (req, res) => {
  try {
    const incomeId = Number(req.params.id);
    if (isNaN(incomeId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid income ID. Must be a number.',
      });
    }

    const { title, amount, category, date, paymentMode, notes, note, description } = req.body || {};

    const userFilter = getScopeFilter(req);
    const income = await Income.findOne({ _id: incomeId, ...userFilter });

    if (!income) {
      return res.status(404).json({
        success: false,
        message: 'Income entry not found',
      });
    }

    if (category !== undefined) {
      const categoryId = await resolveCategory(category, 'income', getAuthUserId(req), { requireActive: true });
      if (!categoryId) {
        return res.status(404).json({
          success: false,
          message: 'Specified category does not exist',
        });
      }
      income.category = categoryId;
    }

    if (title !== undefined || notes !== undefined || note !== undefined || description !== undefined) {
      income.title = title || notes || note || description || income.title;
      income.notes = notes || note || description || income.notes;
    }
    if (amount !== undefined) income.amount = Number(amount);
    if (date !== undefined) income.date = parseDate(date);
    if (paymentMode !== undefined) income.paymentMode = paymentMode;

    const updatedIncome = await income.save();
    const populatedIncome = await updatedIncome.populate('category', 'name');

    res.status(200).json({
      success: true,
      message: 'Income entry updated successfully',
      data: populatedIncome,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to update income entry',
      error: error.message,
    });
  }
};

// @desc    Delete income entry
// @route   DELETE /api/incomes/:id
// @access  Public / Protected
const deleteIncome = async (req, res) => {
  try {
    const incomeId = Number(req.params.id);
    if (isNaN(incomeId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid income ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const income = await Income.findOneAndDelete({ _id: incomeId, ...userFilter });

    if (!income) {
      return res.status(404).json({
        success: false,
        message: 'Income entry not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Income entry deleted successfully',
      data: { id: incomeId },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete income entry',
      error: error.message,
    });
  }
};

// @desc    Get summary / statistics of income
// @route   GET /api/incomes/stats/summary
// @access  Public / Protected
const getIncomeStats = async (req, res) => {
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

    const categoryStats = await Income.aggregate([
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

    const totalIncome = categoryStats.reduce((sum, item) => sum + item.totalAmount, 0);

    res.status(200).json({
      success: true,
      totalIncome,
      byCategory: categoryStats,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get income statistics',
      error: error.message,
    });
  }
};

module.exports = {
  getIncomes,
  getIncomeById,
  createIncome,
  updateIncome,
  deleteIncome,
  getIncomeStats,
};

