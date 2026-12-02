const Expense = require('../models/Expense');
const Petrol = require('../models/Petrol');
const Category = require('../models/Category');
const { parseDate, resolveCategory } = require('../utils/dateAndCategoryHelper');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getScopeFilter, getAuthUserId } = require('../utils/authHelper');

const parseOptionalNonNegative = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const num = Number(raw);
  return !isNaN(num) && num >= 0 ? num : null;
};

const extractFuelFields = (body = {}) => {
  const hasLitres =
    body.litres !== undefined || body.litre !== undefined || body.liters !== undefined || body.liter !== undefined;
  const hasRate =
    body.ratePerLitre !== undefined ||
    body.rate !== undefined ||
    body.rate_per_litre !== undefined ||
    body.pricePerLitre !== undefined ||
    body.pricePerL !== undefined ||
    body.price !== undefined;
  const hasOdo =
    body.odometer !== undefined ||
    body.odometerReading !== undefined ||
    body.odometer_reading !== undefined ||
    body.km !== undefined;

  return {
    hasLitres,
    hasRate,
    hasOdo,
    litres: parseOptionalNonNegative(body.litres ?? body.litre ?? body.liters ?? body.liter),
    ratePerLitre: parseOptionalNonNegative(
      body.ratePerLitre ?? body.rate ?? body.rate_per_litre ?? body.pricePerLitre ?? body.pricePerL ?? body.price
    ),
    odometer: parseOptionalNonNegative(
      body.odometer ?? body.odometerReading ?? body.odometer_reading ?? body.km
    ),
  };
};

const isPetrolCategoryId = async (categoryId) => {
  if (!categoryId) return false;
  const catDoc = await Category.findById(categoryId).select('name').lean();
  return Boolean(catDoc && String(catDoc.name || '').trim().toLowerCase() === 'petrol');
};

const attachFuelDetailsToExpenses = async (expenseDocs) => {
  const docs = Array.isArray(expenseDocs) ? expenseDocs : [expenseDocs];
  const petrolIds = docs.map((d) => d?.petrolId).filter(Boolean);
  let petrolMap = new Map();
  if (petrolIds.length > 0) {
    const petrols = await Petrol.find({ _id: { $in: petrolIds } })
      .select('_id litres ratePerLitre odometer')
      .lean();
    petrolMap = new Map(petrols.map((p) => [String(p._id), p]));
  }
  const formatted = docs.map((doc) => {
    const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
    if (obj.petrolId) {
      const p = petrolMap.get(String(obj.petrolId));
      if (p) {
        obj.litres = p.litres ?? null;
        obj.ratePerLitre = p.ratePerLitre ?? null;
        obj.odometer = p.odometer ?? null;
      }
    }
    return obj;
  });
  return Array.isArray(expenseDocs) ? formatted : formatted[0];
};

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

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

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
    const enrichedExpenses = await attachFuelDetailsToExpenses(expenses);

    res.status(200).json({
      success: true,
      totalExpenses,
      ...pagInfo,
      data: enrichedExpenses,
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

    const enriched = await attachFuelDetailsToExpenses(expense);

    res.status(200).json({
      success: true,
      data: enriched,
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
    const categoryId = await resolveCategory(category, 'expense', userId, { requireActive: true });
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

    // Automatically sync to Petrol module when "Petrol" category is selected
    let createdPetrol = null;
    try {
      if (!req.body?.petrolId && (await isPetrolCategoryId(categoryId))) {
        const fuel = extractFuelFields(req.body);
        createdPetrol = await Petrol.create({
          userId,
          date: expense.date,
          litres: fuel.litres,
          ratePerLitre: fuel.ratePerLitre,
          odometer: fuel.odometer,
          amount: expense.amount,
          notes: expense.notes || expense.title || 'Petrol refill',
          paymentMode: expense.paymentMode,
          expenseId: expense._id,
        });
        expense.petrolId = createdPetrol._id;
        await expense.save();
      }
    } catch (syncErr) {
      console.error('Petrol sync notice on create expense:', syncErr.message);
    }

    const populatedExpense = await expense.populate('category', 'name');
    const responseData = typeof populatedExpense.toJSON === 'function' ? populatedExpense.toJSON() : { ...populatedExpense };
    if (createdPetrol) {
      responseData.litres = createdPetrol.litres ?? null;
      responseData.ratePerLitre = createdPetrol.ratePerLitre ?? null;
      responseData.odometer = createdPetrol.odometer ?? null;
    }

    res.status(201).json({
      success: true,
      message: 'Expense entry recorded successfully',
      data: responseData,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to record expense',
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

    const wasPetrolId = expense.petrolId || null;

    if (category !== undefined) {
      const categoryId = await resolveCategory(category, 'expense', getAuthUserId(req), { requireActive: true });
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

    // Sync updates bidirectionally with Petrol module
    try {
      const isNowPetrol = await isPetrolCategoryId(updatedExpense.category);
      const fuel = extractFuelFields(req.body);

      if (isNowPetrol && wasPetrolId) {
        const petrolUpdate = {
          amount: updatedExpense.amount,
          date: updatedExpense.date,
          paymentMode: updatedExpense.paymentMode,
          notes: updatedExpense.notes || updatedExpense.title || 'Petrol refill',
        };
        if (fuel.hasLitres) petrolUpdate.litres = fuel.litres;
        if (fuel.hasRate) petrolUpdate.ratePerLitre = fuel.ratePerLitre;
        if (fuel.hasOdo) petrolUpdate.odometer = fuel.odometer;

        await Petrol.findOneAndUpdate({ _id: wasPetrolId, ...userFilter }, petrolUpdate);
      } else if (isNowPetrol && !wasPetrolId) {
        const createdPetrol = await Petrol.create({
          userId: updatedExpense.userId,
          date: updatedExpense.date,
          litres: fuel.litres,
          ratePerLitre: fuel.ratePerLitre,
          odometer: fuel.odometer,
          amount: updatedExpense.amount,
          notes: updatedExpense.notes || updatedExpense.title || 'Petrol refill',
          paymentMode: updatedExpense.paymentMode,
          expenseId: updatedExpense._id,
        });
        updatedExpense.petrolId = createdPetrol._id;
        await updatedExpense.save();
      } else if (!isNowPetrol && wasPetrolId) {
        await Petrol.findOneAndDelete({ _id: wasPetrolId, ...userFilter });
        updatedExpense.petrolId = null;
        await updatedExpense.save();
      }
    } catch (syncErr) {
      console.error('Petrol sync notice on update expense:', syncErr.message);
    }

    const populatedExpense = await updatedExpense.populate('category', 'name');
    const enriched = await attachFuelDetailsToExpenses(populatedExpense);

    res.status(200).json({
      success: true,
      message: 'Expense entry updated successfully',
      data: enriched,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to update expense entry',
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

    // Automatically remove linked Petrol entry when deleted from Expenses
    try {
      if (expense.petrolId) {
        await Petrol.findOneAndDelete({ _id: expense.petrolId, ...userFilter });
      }
      await Petrol.deleteMany({ expenseId: expenseId, ...userFilter });
    } catch (syncErr) {
      console.error('Petrol sync notice on delete expense:', syncErr.message);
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
