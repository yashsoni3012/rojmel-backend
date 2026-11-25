const Petrol = require('../models/Petrol');
const Expense = require('../models/Expense');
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

// @desc    Get all petrol entries with filters & pagination
// @route   GET /api/petrol
// @access  Public / Protected
const getPetrols = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      month,
      year,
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

    // 1. Month / Year filter (e.g., "November, 2026")
    const monthFilter = parseMonthYearFilter(month, year);
    if (monthFilter) {
      filter.date = monthFilter;
    }

    // 2. Explicit startDate / endDate overrides or refines date filter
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

    // 3. Payment mode filter
    if (paymentMode) {
      filter.paymentMode = paymentMode;
    }

    // 4. Search keyword filter (matches notes or numeric values)
    if (search && String(search).trim() !== '') {
      const trimmedSearch = String(search).trim();
      const numSearch = Number(trimmedSearch);
      const orConditions = [
        { notes: { $regex: trimmedSearch, $options: 'i' } },
      ];

      if (!isNaN(numSearch)) {
        orConditions.push({ amount: numSearch });
        orConditions.push({ litres: numSearch });
        orConditions.push({ odometer: numSearch });
        orConditions.push({ ratePerLitre: numSearch });
      }

      filter.$or = orConditions;
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortField = sortBy === 'id' ? '_id' : sortBy;

    // Fetch entries: latest posted first by default
    const [petrols, totalItems, summaryAgg] = await Promise.all([
      Petrol.find(filter)
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Petrol.countDocuments(filter),
      Petrol.aggregate([
        { $match: filter },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: '$amount' },
            totalLitres: { $sum: { $ifNull: ['$litres', 0] } },
            avgRate: { $avg: '$ratePerLitre' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const totalPetrol = summaryAgg.length > 0 ? Math.round(summaryAgg[0].totalAmount * 100) / 100 : 0;
    const totalLitres = summaryAgg.length > 0 ? Math.round(summaryAgg[0].totalLitres * 100) / 100 : 0;
    
    let averageRate = 0;
    if (totalLitres > 0) {
      averageRate = Math.round((totalPetrol / totalLitres) * 100) / 100;
    } else if (summaryAgg.length > 0 && summaryAgg[0].avgRate) {
      averageRate = Math.round(summaryAgg[0].avgRate * 100) / 100;
    }

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      totalPetrol,
      totalLitres,
      averageRate,
      ...pagInfo,
      data: petrols,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch petrol entries',
      error: error.message,
    });
  }
};

// @desc    Get single petrol entry by ID
// @route   GET /api/petrol/:id
// @access  Public / Protected
const getPetrolById = async (req, res) => {
  try {
    const petrolId = Number(req.params.id);
    if (isNaN(petrolId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid petrol ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const petrol = await Petrol.findOne({ _id: petrolId, ...userFilter });

    if (!petrol) {
      return res.status(404).json({
        success: false,
        message: 'Petrol entry not found',
      });
    }

    res.status(200).json({
      success: true,
      data: petrol,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch petrol entry',
      error: error.message,
    });
  }
};

// @desc    Create a new petrol entry
// @route   POST /api/petrol
// @access  Public / Protected
const createPetrol = async (req, res) => {
  try {
    const userId = getAuthUserId(req);
    const body = req.body || {};

    const date = body.date;

    // litres: number or null if not provided
    let litres = null;
    const rawLitres = body.litres ?? body.litre ?? body.liters ?? body.liter;
    if (rawLitres !== undefined && rawLitres !== null && String(rawLitres).trim() !== '') {
      const parsedLitres = Number(rawLitres);
      if (!isNaN(parsedLitres) && parsedLitres >= 0) litres = parsedLitres;
    }

    // ratePerLitre: number or null if not provided
    let ratePerLitre = null;
    const rawRate = body.ratePerLitre ?? body.rate ?? body.rate_per_litre ?? body.pricePerLitre ?? body.price;
    if (rawRate !== undefined && rawRate !== null && String(rawRate).trim() !== '') {
      const parsedRate = Number(rawRate);
      if (!isNaN(parsedRate) && parsedRate >= 0) ratePerLitre = parsedRate;
    }

    // odometer: number or null if not provided
    let odometer = null;
    const rawOdo = body.odometer ?? body.odometerReading ?? body.odometer_reading ?? body.km;
    if (rawOdo !== undefined && rawOdo !== null && String(rawOdo).trim() !== '') {
      const parsedOdo = Number(rawOdo);
      if (!isNaN(parsedOdo) && parsedOdo >= 0) odometer = parsedOdo;
    }

    let amount = body.amount ?? body.totalAmount ?? body.total_amount;
    const notes = body.notes ?? body.note ?? body.description ?? '';
    const paymentMode = body.paymentMode || 'Cash';

    let numAmount = Number(amount);

    // Auto-calculate amount if missing but litres and ratePerLitre are provided
    if ((amount === undefined || amount === null || String(amount).trim() === '' || isNaN(numAmount) || numAmount <= 0)) {
      if (litres !== null && ratePerLitre !== null && litres > 0 && ratePerLitre > 0) {
        numAmount = Math.round(litres * ratePerLitre * 100) / 100;
      }
    }

    if (isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a valid positive number',
      });
    }

    const petrolData = {
      userId,
      date: parseDate(date),
      litres,
      ratePerLitre,
      odometer,
      amount: numAmount,
      notes: typeof notes === 'string' ? notes.trim() : '',
      paymentMode,
    };

    // Automatically sync with Expense module under "Petrol" category
    try {
      const petrolCategoryId = await resolveCategory('Petrol', 'expense', userId);
      const expense = await Expense.create({
        userId,
        title: 'Petrol',
        amount: numAmount,
        category: petrolCategoryId,
        date: petrolData.date,
        paymentMode: petrolData.paymentMode,
        notes: petrolData.notes || 'Petrol refill',
      });
      petrolData.expenseId = expense._id;
    } catch (syncErr) {
      console.error('Expense sync notice on create:', syncErr.message);
    }

    const petrol = await Petrol.create(petrolData);

    // Link back to petrol in expense record
    if (petrol.expenseId) {
      await Expense.findOneAndUpdate({ _id: petrol.expenseId, userId }, { petrolId: petrol._id });
    }

    res.status(201).json({
      success: true,
      message: 'Petrol entry recorded successfully',
      data: petrol,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to record petrol entry',
      error: error.message,
    });
  }
};

// @desc    Update petrol entry (PATCH & PUT)
// @route   PATCH /api/petrol/:id
// @access  Public / Protected
const updatePetrol = async (req, res) => {
  try {
    const petrolId = Number(req.params.id);
    if (isNaN(petrolId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid petrol ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const petrol = await Petrol.findOne({ _id: petrolId, ...userFilter });

    if (!petrol) {
      return res.status(404).json({
        success: false,
        message: 'Petrol entry not found',
      });
    }

    const body = req.body || {};

    if (body.date !== undefined) {
      petrol.date = parseDate(body.date);
    }

    if (body.notes !== undefined || body.note !== undefined || body.description !== undefined) {
      petrol.notes = body.notes ?? body.note ?? body.description ?? petrol.notes;
    }

    if (body.paymentMode !== undefined) {
      petrol.paymentMode = body.paymentMode;
    }

    if (body.odometer !== undefined || body.odometerReading !== undefined || body.odometer_reading !== undefined || body.km !== undefined) {
      const rawOdo = body.odometer ?? body.odometerReading ?? body.odometer_reading ?? body.km;
      if (rawOdo === null || String(rawOdo).trim() === '') {
        petrol.odometer = null;
      } else {
        const odo = Number(rawOdo);
        if (!isNaN(odo) && odo >= 0) petrol.odometer = odo;
      }
    }

    const hasLitres = body.litres !== undefined || body.litre !== undefined || body.liters !== undefined || body.liter !== undefined;
    const hasRate = body.ratePerLitre !== undefined || body.rate !== undefined || body.rate_per_litre !== undefined || body.pricePerLitre !== undefined || body.price !== undefined;
    const hasAmount = body.amount !== undefined || body.totalAmount !== undefined || body.total_amount !== undefined;

    if (hasLitres) {
      const rawLit = body.litres ?? body.litre ?? body.liters ?? body.liter;
      if (rawLit === null || String(rawLit).trim() === '') {
        petrol.litres = null;
      } else {
        const lit = Number(rawLit);
        if (!isNaN(lit) && lit >= 0) petrol.litres = lit;
      }
    }

    if (hasRate) {
      const rawRate = body.ratePerLitre ?? body.rate ?? body.rate_per_litre ?? body.pricePerLitre ?? body.price;
      if (rawRate === null || String(rawRate).trim() === '') {
        petrol.ratePerLitre = null;
      } else {
        const r = Number(rawRate);
        if (!isNaN(r) && r >= 0) petrol.ratePerLitre = r;
      }
    }

    if (hasAmount) {
      const amt = Number(body.amount ?? body.totalAmount ?? body.total_amount);
      if (!isNaN(amt) && amt > 0) petrol.amount = amt;
    }

    const updatedPetrol = await petrol.save();

    // Sync updates to associated Expense entry
    try {
      if (updatedPetrol.expenseId) {
        await Expense.findOneAndUpdate(
          { _id: updatedPetrol.expenseId, ...userFilter },
          {
            amount: updatedPetrol.amount,
            date: updatedPetrol.date,
            paymentMode: updatedPetrol.paymentMode,
            notes: updatedPetrol.notes || 'Petrol refill',
          }
        );
      } else {
        const petrolCategoryId = await resolveCategory('Petrol', 'expense', updatedPetrol.userId);
        const expense = await Expense.create({
          userId: updatedPetrol.userId,
          title: 'Petrol',
          amount: updatedPetrol.amount,
          category: petrolCategoryId,
          date: updatedPetrol.date,
          paymentMode: updatedPetrol.paymentMode,
          notes: updatedPetrol.notes || 'Petrol refill',
          petrolId: updatedPetrol._id,
        });
        updatedPetrol.expenseId = expense._id;
        await updatedPetrol.save();
      }
    } catch (syncErr) {
      console.error('Expense sync notice on update:', syncErr.message);
    }

    res.status(200).json({
      success: true,
      message: 'Petrol entry updated successfully',
      data: updatedPetrol,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update petrol entry',
      error: error.message,
    });
  }
};

// @desc    Delete petrol entry
// @route   DELETE /api/petrol/:id
// @access  Public / Protected
const deletePetrol = async (req, res) => {
  try {
    const petrolId = Number(req.params.id);
    if (isNaN(petrolId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid petrol ID. Must be a number.',
      });
    }

    const userFilter = getScopeFilter(req);
    const petrol = await Petrol.findOne({ _id: petrolId, ...userFilter });

    if (!petrol) {
      return res.status(404).json({
        success: false,
        message: 'Petrol entry not found',
      });
    }

    // Automatically remove associated Expense entry
    try {
      if (petrol.expenseId) {
        await Expense.findOneAndDelete({ _id: petrol.expenseId, ...userFilter });
      }
      await Expense.deleteMany({ petrolId: petrolId, ...userFilter });
    } catch (syncErr) {
      console.error('Expense sync notice on delete:', syncErr.message);
    }

    await Petrol.findOneAndDelete({ _id: petrolId, ...userFilter });

    res.status(200).json({
      success: true,
      message: 'Petrol entry deleted successfully',
      data: { id: petrolId },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete petrol entry',
      error: error.message,
    });
  }
};

// @desc    Get summary / statistics of petrol entries
// @route   GET /api/petrol/stats/summary
// @access  Public / Protected
const getPetrolStats = async (req, res) => {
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

    const [overallStats, monthlyAgg] = await Promise.all([
      Petrol.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            totalAmount: { $sum: '$amount' },
            totalLitres: { $sum: { $ifNull: ['$litres', 0] } },
            avgRate: { $avg: '$ratePerLitre' },
            count: { $sum: 1 },
          },
        },
      ]),
      Petrol.aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              year: { $year: '$date' },
              month: { $month: '$date' },
            },
            totalAmount: { $sum: '$amount' },
            totalLitres: { $sum: { $ifNull: ['$litres', 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': -1, '_id.month': -1 } },
      ]),
    ]);

    const totalPetrol = overallStats.length > 0 ? Math.round(overallStats[0].totalAmount * 100) / 100 : 0;
    const totalLitres = overallStats.length > 0 ? Math.round(overallStats[0].totalLitres * 100) / 100 : 0;
    
    let averageRate = 0;
    if (totalLitres > 0) {
      averageRate = Math.round((totalPetrol / totalLitres) * 100) / 100;
    } else if (overallStats.length > 0 && overallStats[0].avgRate) {
      averageRate = Math.round(overallStats[0].avgRate * 100) / 100;
    }

    const totalEntries = overallStats.length > 0 ? overallStats[0].count : 0;

    const formattedMonthly = monthlyAgg.map((item) => ({
      year: item._id.year,
      month: item._id.month,
      totalAmount: Math.round(item.totalAmount * 100) / 100,
      totalLitres: Math.round(item.totalLitres * 100) / 100,
      count: item.count,
    }));

    res.status(200).json({
      success: true,
      totalPetrol,
      totalAmount: totalPetrol,
      totalLitres,
      averageRate,
      totalEntries,
      monthlyStats: formattedMonthly,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get petrol statistics',
      error: error.message,
    });
  }
};

module.exports = {
  getPetrols,
  getPetrolById,
  createPetrol,
  updatePetrol,
  deletePetrol,
  getPetrolStats,
};
