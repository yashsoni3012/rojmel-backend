const Savings = require('../models/Savings');
const Category = require('../models/Category');
const { parseDate, resolveCategory } = require('../utils/dateAndCategoryHelper');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getScopeFilter, getAuthUserId } = require('../utils/authHelper');

/**
 * Helper to parse month & year queries (e.g. "November, 2026", "2026-11", month="11", year="2026")
 */
const parseMonthYearFilter = (monthInput, yearInput) => {
  if (!monthInput && !yearInput) return null;

  let year = yearInput ? parseInt(yearInput, 10) : null;
  let monthIndex = null;

  const monthNames = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december'
  ];
  const shortMonthNames = [
    'jan', 'feb', 'mar', 'apr', 'may', 'jun',
    'jul', 'aug', 'sep', 'oct', 'nov', 'dec'
  ];

  if (monthInput) {
    const rawMonthStr = String(monthInput).trim();

    // Check format "YYYY-MM" (e.g. "2026-11")
    const ymMatch = rawMonthStr.match(/^(\d{4})[-/](\d{1,2})$/);
    if (ymMatch) {
      year = parseInt(ymMatch[1], 10);
      monthIndex = parseInt(ymMatch[2], 10) - 1;
    } else {
      // Check format "November, 2026" or "Nov 2026" or "November 2026"
      const textYearMatch = rawMonthStr.match(/([a-zA-Z]+)[,\s]+(\d{4})/);
      if (textYearMatch) {
        const mStr = textYearMatch[1].toLowerCase();
        year = parseInt(textYearMatch[2], 10);
        const idxFull = monthNames.indexOf(mStr);
        const idxShort = shortMonthNames.indexOf(mStr.substring(0, 3));
        monthIndex = idxFull !== -1 ? idxFull : idxShort;
      } else {
        // Pure text month (e.g. "November")
        const lower = rawMonthStr.toLowerCase();
        const idxFull = monthNames.indexOf(lower);
        const idxShort = shortMonthNames.indexOf(lower.substring(0, 3));
        if (idxFull !== -1) monthIndex = idxFull;
        else if (idxShort !== -1) monthIndex = idxShort;
        else {
          // Numeric month (1 to 12)
          const num = parseInt(rawMonthStr, 10);
          if (!isNaN(num) && num >= 1 && num <= 12) {
            monthIndex = num - 1;
          }
        }
      }
    }
  }

  // Default year to current year if only month was provided
  if (year === null || isNaN(year)) {
    year = new Date().getFullYear();
  }

  if (monthIndex !== null && !isNaN(monthIndex) && monthIndex >= 0 && monthIndex <= 11) {
    const start = new Date(year, monthIndex, 1, 0, 0, 0, 0);
    const end = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
    return { $gte: start, $lte: end };
  } else if (year) {
    const start = new Date(year, 0, 1, 0, 0, 0, 0);
    const end = new Date(year, 11, 31, 23, 59, 59, 999);
    return { $gte: start, $lte: end };
  }

  return null;
};

// @desc    Get all savings entries with filters & pagination
// @route   GET /api/savings
// @access  Public / Protected
const getSavings = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      month,
      year,
      category,
      paymentMode,
      search,
      page = 1,
      limit = 20,
      item_per_page,
      sortBy = '_id',
      order = 'desc',
    } = req.query;

    const filter = {};
    const userFilter = getScopeFilter(req);
    Object.assign(filter, userFilter);

    // 1. Month / Year filter (e.g. "November, 2026")
    const monthFilter = parseMonthYearFilter(month, year);
    if (monthFilter) {
      filter.date = monthFilter;
    }

    // 2. Explicit startDate / endDate
    if (startDate || endDate) {
      filter.date = filter.date || {};
      if (startDate) {
        filter.date.$gte = parseDate(startDate);
      }
      if (endDate) {
        const end = parseDate(endDate);
        end.setHours(23, 59, 59, 999);
        filter.date.$lte = end;
      }
    }

    // 3. Category filter (by ID or name)
    if (category) {
      const resolvedCatId = await resolveCategory(category, 'savings', req.user?.userId);
      if (resolvedCatId) {
        filter.category = resolvedCatId;
      }
    }

    // 4. Payment mode filter
    if (paymentMode) {
      filter.paymentMode = paymentMode;
    }

    // 5. Search keyword filter (matches notes, amount, or category name)
    if (search && String(search).trim() !== '') {
      const trimmedSearch = String(search).trim();
      const numSearch = Number(trimmedSearch);

      // Search matching categories scoped to current user + defaults
      const authUserId = getAuthUserId(req);
      const catQuery = {
        name: { $regex: trimmedSearch, $options: 'i' },
        $or: [{ userId: authUserId }, { isDefault: true }, { userId: null }],
      };
      const matchingCats = await Category.find(catQuery).select('_id');
      const catIds = matchingCats.map((c) => c._id);

      const orConditions = [
        { notes: { $regex: trimmedSearch, $options: 'i' } },
      ];

      if (catIds.length > 0) {
        orConditions.push({ category: { $in: catIds } });
      }

      if (!isNaN(numSearch)) {
        orConditions.push({ amount: numSearch });
      }

      filter.$or = orConditions;
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortField = sortBy === 'id' ? '_id' : sortBy;

    // Fetch entries: latest posted first by default
    const [savings, totalItems, totalAmountAgg] = await Promise.all([
      Savings.find(filter)
        .populate('category', 'name')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Savings.countDocuments(filter),
      Savings.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    const totalSavings = totalAmountAgg.length > 0 ? Math.round(totalAmountAgg[0].total * 100) / 100 : 0;
    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    // Daily average based on standard 30-day month as shown in UI ("₹16.67 Per day of a 30 day month" for ₹500)
    const dailyAverage = Math.round((totalSavings / 30) * 100) / 100;

    res.status(200).json({
      success: true,
      totalSavings,
      dailyAverage,
      ...pagInfo,
      data: savings,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch savings entries',
      error: error.message,
    });
  }
};

// @desc    Get single savings entry by ID
// @route   GET /api/savings/:id
// @access  Public / Protected
const getSavingsById = async (req, res) => {
  try {
    const savingsId = Number(req.params.id);
    if (isNaN(savingsId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid savings ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const savings = await Savings.findOne({ _id: savingsId, ...userFilter }).populate('category', 'name');

    if (!savings) {
      return res.status(404).json({
        success: false,
        message: 'Savings entry not found',
      });
    }

    res.status(200).json({
      success: true,
      data: savings,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch savings entry',
      error: error.message,
    });
  }
};

// @desc    Create a new savings entry
// @route   POST /api/savings
// @access  Public / Protected
const createSavings = async (req, res) => {
  try {
    const userId = getAuthUserId(req);
    const { date, category, amount, totalAmount, notes, note, description, paymentMode } = req.body || {};

    const rawAmount = amount ?? totalAmount;
    if (rawAmount === undefined || rawAmount === null || String(rawAmount).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Amount is required',
      });
    }

    const numAmount = Number(rawAmount);
    if (isNaN(numAmount) || numAmount <= 0) {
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

    // Resolves category foreign key object ID (finds existing or creates with type 'savings')
    const categoryId = await resolveCategory(category, 'savings', userId, { requireActive: true });
    if (!categoryId) {
      return res.status(404).json({
        success: false,
        message: 'Specified category could not be resolved',
      });
    }

    const savings = await Savings.create({
      userId,
      date: parseDate(date),
      category: categoryId,
      amount: numAmount,
      notes: typeof (notes ?? note ?? description) === 'string' ? (notes ?? note ?? description).trim() : '',
      paymentMode: paymentMode || 'Cash',
    });

    const populatedSavings = await savings.populate('category', 'name');

    res.status(201).json({
      success: true,
      message: 'Savings entry recorded successfully',
      data: populatedSavings,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to record savings entry',
      error: error.message,
    });
  }
};

// @desc    Update savings entry (PATCH & PUT)
// @route   PATCH /api/savings/:id
// @access  Public / Protected
const updateSavings = async (req, res) => {
  try {
    const savingsId = Number(req.params.id);
    if (isNaN(savingsId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid savings ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const savings = await Savings.findOne({ _id: savingsId, ...userFilter });

    if (!savings) {
      return res.status(404).json({
        success: false,
        message: 'Savings entry not found',
      });
    }

    const { date, category, amount, totalAmount, notes, note, description, paymentMode } = req.body || {};

    if (category !== undefined) {
      const categoryId = await resolveCategory(category, 'savings', savings.userId, { requireActive: true });
      if (!categoryId) {
        return res.status(404).json({
          success: false,
          message: 'Specified category could not be resolved',
        });
      }
      savings.category = categoryId;
    }

    if (date !== undefined) {
      savings.date = parseDate(date);
    }

    const rawAmount = amount ?? totalAmount;
    if (rawAmount !== undefined) {
      const numAmt = Number(rawAmount);
      if (!isNaN(numAmt) && numAmt > 0) savings.amount = numAmt;
    }

    if (notes !== undefined || note !== undefined || description !== undefined) {
      savings.notes = notes ?? note ?? description ?? savings.notes;
    }

    if (paymentMode !== undefined) {
      savings.paymentMode = paymentMode;
    }

    const updatedSavings = await savings.save();
    const populated = await updatedSavings.populate('category', 'name');

    res.status(200).json({
      success: true,
      message: 'Savings entry updated successfully',
      data: populated,
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Failed to update savings entry',
      error: error.message,
    });
  }
};

// @desc    Delete savings entry
// @route   DELETE /api/savings/:id
// @access  Public / Protected
const deleteSavings = async (req, res) => {
  try {
    const savingsId = Number(req.params.id);
    if (isNaN(savingsId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid savings ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const savings = await Savings.findOneAndDelete({ _id: savingsId, ...userFilter });

    if (!savings) {
      return res.status(404).json({
        success: false,
        message: 'Savings entry not found',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Savings entry deleted successfully',
      data: { id: savingsId },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete savings entry',
      error: error.message,
    });
  }
};

// @desc    Get summary / statistics of savings
// @route   GET /api/savings/stats/summary
// @access  Public / Protected
const getSavingsStats = async (req, res) => {
  try {
    const { startDate, endDate, month, year } = req.query;
    const match = {};
    const userFilter = getScopeFilter(req);
    Object.assign(match, userFilter);

    const monthFilter = parseMonthYearFilter(month, year);
    if (monthFilter) {
      match.date = monthFilter;
    }

    if (startDate || endDate) {
      match.date = match.date || {};
      if (startDate) match.date.$gte = parseDate(startDate);
      if (endDate) {
        const end = parseDate(endDate);
        end.setHours(23, 59, 59, 999);
        match.date.$lte = end;
      }
    }

    const [categoryStats, monthlyAgg] = await Promise.all([
      Savings.aggregate([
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
      ]),
      Savings.aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              year: { $year: '$date' },
              month: { $month: '$date' },
            },
            totalAmount: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': -1, '_id.month': -1 } },
      ]),
    ]);

    const totalSavings = categoryStats.reduce((sum, item) => sum + item.totalAmount, 0);
    const dailyAverage = Math.round((totalSavings / 30) * 100) / 100;
    const totalEntries = categoryStats.reduce((sum, item) => sum + item.count, 0);

    const formattedMonthly = monthlyAgg.map((item) => ({
      year: item._id.year,
      month: item._id.month,
      totalAmount: Math.round(item.totalAmount * 100) / 100,
      count: item.count,
    }));

    res.status(200).json({
      success: true,
      totalSavings,
      dailyAverage,
      totalEntries,
      byCategory: categoryStats,
      monthlyStats: formattedMonthly,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get savings statistics',
      error: error.message,
    });
  }
};

module.exports = {
  getSavings,
  getSavingsById,
  createSavings,
  updateSavings,
  deleteSavings,
  getSavingsStats,
};
