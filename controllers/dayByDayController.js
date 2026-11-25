const Income = require('../models/Income');
const Expense = require('../models/Expense');
const Savings = require('../models/Savings');
const { parseDate } = require('../utils/dateAndCategoryHelper');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getScopeFilter } = require('../utils/authHelper');

/**
 * Helper to get YYYY-MM-DD in Asia/Kolkata timezone
 */
const getYMDKey = (dateVal) => {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const m = {};
  parts.forEach((p) => {
    m[p.type] = p.value;
  });
  return `${m.year}-${m.month}-${m.day}`;
};

/**
 * Formats date as "Tue, 17 Nov, 2026"
 */
const formatFriendlyDate = (dateVal) => {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).formatToParts(d);
  const m = {};
  parts.forEach((p) => {
    m[p.type] = p.value;
  });
  return `${m.weekday}, ${m.day} ${m.month}, ${m.year}`;
};

/**
 * Helper to parse month & year queries (e.g. "November, 2026", "2026-11", month="11", year="2026")
 * Returns null if month is "all" or if neither month nor year is provided.
 */
const parseMonthYearFilter = (monthInput, yearInput) => {
  if (!monthInput && !yearInput) return null;
  if (monthInput && String(monthInput).trim().toLowerCase() === 'all') return null;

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

    // Format "YYYY-MM" (e.g. "2026-11")
    const ymMatch = rawMonthStr.match(/^(\d{4})[-/](\d{1,2})$/);
    if (ymMatch) {
      year = parseInt(ymMatch[1], 10);
      monthIndex = parseInt(ymMatch[2], 10) - 1;
    } else {
      // Format "November, 2026" or "Nov 2026" or "November 2026"
      const textYearMatch = rawMonthStr.match(/([a-zA-Z]+)[,\s]+(\d{4})/);
      if (textYearMatch) {
        const mStr = textYearMatch[1].toLowerCase();
        year = parseInt(textYearMatch[2], 10);
        const idxFull = monthNames.indexOf(mStr);
        const idxShort = shortMonthNames.indexOf(mStr.substring(0, 3));
        monthIndex = idxFull !== -1 ? idxFull : idxShort;
      } else {
        // Pure month string
        const lower = rawMonthStr.toLowerCase();
        const idxFull = monthNames.indexOf(lower);
        const idxShort = shortMonthNames.indexOf(lower.substring(0, 3));
        if (idxFull !== -1) monthIndex = idxFull;
        else if (idxShort !== -1) monthIndex = idxShort;
        else {
          const num = parseInt(rawMonthStr, 10);
          if (!isNaN(num) && num >= 1 && num <= 12) {
            monthIndex = num - 1;
          }
        }
      }
    }
  }

  // If year is not specified, default to current year
  if (year === null || isNaN(year)) {
    year = new Date().getFullYear();
  }
  // If month is not specified, default to full year range
  if (monthIndex === null || isNaN(monthIndex)) {
    const start = new Date(year, 0, 1, 0, 0, 0, 0);
    const end = new Date(year, 11, 31, 23, 59, 59, 999);
    return { $gte: start, $lte: end };
  }

  const start = new Date(year, monthIndex, 1, 0, 0, 0, 0);
  const end = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
  return { $gte: start, $lte: end };
};

// @desc    Get Day by Day breakdown (Income, Expense, Savings & Net Balance)
// @route   GET /api/day-by-day
// @access  Protected
const getDayByDay = async (req, res) => {
  try {
    const {
      month,
      year,
      startDate,
      endDate,
      search,
      activityFilter = 'all',
      page = 1,
      limit = 31,
      item_per_page,
      sortBy = 'date',
      order = 'desc',
    } = req.query;

    const dateFilter = {};

    // 1. Month / Year filter (supports "November, 2026", "2026-11", "all", etc.)
    if (month || year) {
      const monthRange = parseMonthYearFilter(month, year);
      if (monthRange) {
        dateFilter.date = monthRange;
      }
    }

    // 2. Explicit startDate / endDate
    if (startDate || endDate) {
      dateFilter.date = dateFilter.date || {};
      if (startDate) dateFilter.date.$gte = parseDate(startDate);
      if (endDate) {
        const end = parseDate(endDate);
        end.setHours(23, 59, 59, 999);
        dateFilter.date.$lte = end;
      }
    }

    const userFilter = getScopeFilter(req);
    const queryFilter = { ...dateFilter, ...userFilter };

    // Fetch all 3 collections concurrently for the date range
    const [incomes, expenses, savings] = await Promise.all([
      Income.find(queryFilter).populate('category', 'name').sort({ date: -1, _id: -1 }),
      Expense.find(queryFilter).populate('category', 'name').sort({ date: -1, _id: -1 }),
      Savings.find(queryFilter).populate('category', 'name').sort({ date: -1, _id: -1 }),
    ]);

    // Group entries day by day
    const daysMap = new Map();

    const getOrCreateDay = (rawDate) => {
      const ymd = getYMDKey(rawDate);
      if (!daysMap.has(ymd)) {
        const dateObj = new Date(rawDate);
        const [y, m, d] = ymd.split('-').map(Number);
        const dayNormalizedTimestamp = new Date(y, m - 1, d, 12, 0, 0).getTime();
        daysMap.set(ymd, {
          date: ymd,
          formattedDate: formatFriendlyDate(dateObj),
          timestamp: dayNormalizedTimestamp,
          day: d,
          income: 0,
          expense: 0,
          savings: 0,
          netBalance: 0,
          totalEntries: 0,
          incomes: [],
          expenses: [],
          savingsEntries: [],
          entries: [],
        });
      }
      return daysMap.get(ymd);
    };

    // Aggregate incomes
    incomes.forEach((item) => {
      const dayData = getOrCreateDay(item.date);
      const amt = Number(item.amount) || 0;
      dayData.income += amt;
      dayData.totalEntries += 1;
      const doc = item.toJSON ? item.toJSON() : item;
      dayData.incomes.push(doc);
      dayData.entries.push({
        type: 'income',
        _id: doc._id,
        title: doc.title || 'Income',
        amount: amt,
        category: doc.category,
        paymentMode: doc.paymentMode,
        notes: doc.notes,
        date: doc.date,
      });
    });

    // Aggregate expenses
    expenses.forEach((item) => {
      const dayData = getOrCreateDay(item.date);
      const amt = Number(item.amount) || 0;
      dayData.expense += amt;
      dayData.totalEntries += 1;
      const doc = item.toJSON ? item.toJSON() : item;
      dayData.expenses.push(doc);
      dayData.entries.push({
        type: 'expense',
        _id: doc._id,
        title: doc.title || 'Expense',
        amount: amt,
        category: doc.category,
        paymentMode: doc.paymentMode,
        notes: doc.notes,
        date: doc.date,
      });
    });

    // Aggregate savings
    savings.forEach((item) => {
      const dayData = getOrCreateDay(item.date);
      const amt = Number(item.amount) || 0;
      dayData.savings += amt;
      dayData.totalEntries += 1;
      const doc = item.toJSON ? item.toJSON() : item;
      dayData.savingsEntries.push(doc);
      dayData.entries.push({
        type: 'savings',
        _id: doc._id,
        title: 'Savings',
        amount: amt,
        category: doc.category,
        paymentMode: doc.paymentMode,
        notes: doc.notes,
        date: doc.date,
      });
    });

    // Convert map to array and calculate net balances
    let daysArray = Array.from(daysMap.values()).map((d) => {
      d.income = Math.round(d.income * 100) / 100;
      d.expense = Math.round(d.expense * 100) / 100;
      d.savings = Math.round(d.savings * 100) / 100;
      d.netBalance = Math.round((d.income - d.expense - d.savings) * 100) / 100;
      return d;
    });

    // Calculate overall totals for the 4 top cards
    const totalIncome = Math.round(incomes.reduce((sum, i) => sum + (Number(i.amount) || 0), 0) * 100) / 100;
    const totalExpenses = Math.round(expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0) * 100) / 100;
    const totalSavings = Math.round(savings.reduce((sum, s) => sum + (Number(s.amount) || 0), 0) * 100) / 100;
    const netBalance = Math.round((totalIncome - totalExpenses - totalSavings) * 100) / 100;

    // Apply Activity Filter (matches the Activity Filter dropdown in UI)
    const actFilter = String(activityFilter).toLowerCase().trim();
    if (actFilter === 'income') {
      daysArray = daysArray.filter((d) => d.income > 0);
    } else if (actFilter === 'expense' || actFilter === 'expenses') {
      daysArray = daysArray.filter((d) => d.expense > 0);
    } else if (actFilter === 'savings' || actFilter === 'saving') {
      daysArray = daysArray.filter((d) => d.savings > 0);
    } else if (actFilter === 'positive') {
      daysArray = daysArray.filter((d) => d.netBalance > 0);
    } else if (actFilter === 'negative') {
      daysArray = daysArray.filter((d) => d.netBalance < 0);
    }

    // Apply Search Filter (Search dates e.g. "15", "Nov", or amounts e.g. "500")
    if (search && String(search).trim() !== '') {
      const q = String(search).trim().toLowerCase();
      const numQ = Number(q);

      daysArray = daysArray.filter((d) => {
        // Match in date string or formatted date
        if (d.formattedDate.toLowerCase().includes(q)) return true;
        if (d.date.toLowerCase().includes(q)) return true;
        if (String(d.day) === q) return true;

        // Match in amounts
        if (!isNaN(numQ)) {
          if (d.income === numQ || d.expense === numQ || d.savings === numQ || d.netBalance === numQ) return true;
        }

        // Match in notes or categories or individual entry amounts
        const hasMatchingEntry = d.entries.some((entry) => {
          if (!isNaN(numQ) && entry.amount === numQ) return true;
          if (entry.notes && entry.notes.toLowerCase().includes(q)) return true;
          if (entry.category && typeof entry.category === 'object' && entry.category.name) {
            if (entry.category.name.toLowerCase().includes(q)) return true;
          }
          if (entry.title && entry.title.toLowerCase().includes(q)) return true;
          return false;
        });

        return hasMatchingEntry;
      });
    }

    // Sort: Default latest date first
    const sortMultiplier = order === 'asc' ? 1 : -1;
    daysArray.sort((a, b) => {
      if (sortBy === 'income') return (a.income - b.income) * sortMultiplier;
      if (sortBy === 'expense') return (a.expense - b.expense) * sortMultiplier;
      if (sortBy === 'savings') return (a.savings - b.savings) * sortMultiplier;
      if (sortBy === 'netBalance') return (a.netBalance - b.netBalance) * sortMultiplier;
      return (a.timestamp - b.timestamp) * sortMultiplier;
    });

    const totalDays = daysArray.length;
    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 31);
    const paginatedDays = daysArray.slice(skip, skip + itemPerPage);
    const pagInfo = formatPagination(totalDays, currentPage, itemPerPage);

    // Return only the daily amounts (Date, Income, Expense, Savings, Net balance) per UI specification
    const formattedData = paginatedDays.map((d) => {
      if (req.query.includeDetails === 'true') {
        return d;
      }
      return {
        date: d.formattedDate,
        income: d.income,
        expense: d.expense,
        savings: d.savings,
        netBalance: d.netBalance,
      };
    });

    res.status(200).json({
      success: true,
      totalIncome,
      totalExpenses,
      totalSavings,
      netBalance,
      summary: {
        totalIncome,
        totalExpenses,
        totalSavings,
        netBalance,
      },
      activityFilter: actFilter,
      totalRecordedDays: totalDays,
      ...pagInfo,
      data: formattedData,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch Day by day records',
      error: error.message,
    });
  }
};

// @desc    Get summary / statistics for Day by day
// @route   GET /api/day-by-day/stats/summary
// @access  Protected
const getDayByDayStats = async (req, res) => {
  try {
    const { month, year, startDate, endDate } = req.query;

    const dateFilter = {};
    if (month || year) {
      const monthRange = parseMonthYearFilter(month, year);
      if (monthRange) {
        dateFilter.date = monthRange;
      }
    }
    if (startDate || endDate) {
      dateFilter.date = dateFilter.date || {};
      if (startDate) dateFilter.date.$gte = parseDate(startDate);
      if (endDate) {
        const end = parseDate(endDate);
        end.setHours(23, 59, 59, 999);
        dateFilter.date.$lte = end;
      }
    }

    const userFilter = getScopeFilter(req);
    const match = { ...dateFilter, ...userFilter };

    const [incomeAgg, expenseAgg, savingsAgg] = await Promise.all([
      Income.aggregate([
        { $match: match },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      Expense.aggregate([
        { $match: match },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      Savings.aggregate([
        { $match: match },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);

    const totalIncome = incomeAgg.length > 0 ? Math.round(incomeAgg[0].total * 100) / 100 : 0;
    const totalExpenses = expenseAgg.length > 0 ? Math.round(expenseAgg[0].total * 100) / 100 : 0;
    const totalSavings = savingsAgg.length > 0 ? Math.round(savingsAgg[0].total * 100) / 100 : 0;
    const netBalance = Math.round((totalIncome - totalExpenses - totalSavings) * 100) / 100;

    res.status(200).json({
      success: true,
      totalIncome,
      totalExpenses,
      totalSavings,
      netBalance,
      counts: {
        incomeEntries: incomeAgg.length > 0 ? incomeAgg[0].count : 0,
        expenseEntries: expenseAgg.length > 0 ? expenseAgg[0].count : 0,
        savingsEntries: savingsAgg.length > 0 ? savingsAgg[0].count : 0,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch Day by day statistics',
      error: error.message,
    });
  }
};

// @desc    Get detailed entries for a specific date
// @route   GET /api/day-by-day/:date
// @access  Protected
const getDayDetails = async (req, res) => {
  try {
    const rawDate = req.params.date;
    const targetDate = parseDate(rawDate);
    if (!targetDate || isNaN(targetDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date format. Use DD-MM-YYYY or YYYY-MM-DD.',
      });
    }

    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    const userFilter = getScopeFilter(req);
    const filter = { date: { $gte: startOfDay, $lte: endOfDay }, ...userFilter };

    const [incomes, expenses, savings] = await Promise.all([
      Income.find(filter).populate('category', 'name').sort({ _id: -1 }),
      Expense.find(filter).populate('category', 'name').sort({ _id: -1 }),
      Savings.find(filter).populate('category', 'name').sort({ _id: -1 }),
    ]);

    const incomeTotal = Math.round(incomes.reduce((sum, i) => sum + (Number(i.amount) || 0), 0) * 100) / 100;
    const expenseTotal = Math.round(expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0) * 100) / 100;
    const savingsTotal = Math.round(savings.reduce((sum, s) => sum + (Number(s.amount) || 0), 0) * 100) / 100;
    const netBalance = Math.round((incomeTotal - expenseTotal - savingsTotal) * 100) / 100;

    res.status(200).json({
      success: true,
      date: getYMDKey(targetDate),
      formattedDate: formatFriendlyDate(targetDate),
      income: incomeTotal,
      expense: expenseTotal,
      savings: savingsTotal,
      netBalance,
      totalEntries: incomes.length + expenses.length + savings.length,
      data: {
        incomes,
        expenses,
        savings,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch day details',
      error: error.message,
    });
  }
};

module.exports = {
  getDayByDay,
  getDayByDayStats,
  getDayDetails,
};
