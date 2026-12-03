const Subscription = require('../models/Subscription');
const User = require('../models/User');
const Income = require('../models/Income');
const Expense = require('../models/Expense');
const Petrol = require('../models/Petrol');
const Savings = require('../models/Savings');

const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const getYearMonthIST = (rawDate) => {
  const d = rawDate instanceof Date ? rawDate : new Date(rawDate || Date.now());
  if (isNaN(d.getTime())) return { year: null, monthIdx: null, monthKey: '', monthLabel: '—' };
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);
  const map = {};
  parts.forEach((p) => {
    map[p.type] = p.value;
  });
  const year = parseInt(map.year, 10);
  const monthIdx = parseInt(map.month, 10) - 1;
  if (isNaN(year) || isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return { year: null, monthIdx: null, monthKey: '', monthLabel: '—' };
  }
  return {
    year,
    monthIdx,
    monthKey: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
    monthLabel: `${MONTH_NAMES_SHORT[monthIdx]} ${year}`,
  };
};

const parseMonthRange = (monthQuery) => {
  if (!monthQuery || String(monthQuery).trim().toLowerCase() === 'all') {
    return null;
  }
  const match = String(monthQuery).trim().match(/^(\d{4})-(\d{1,2})$/);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const monthIdx = parseInt(match[2], 10) - 1;
  if (isNaN(year) || isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return null;
  }

  const start = new Date(year, monthIdx, 1, 0, 0, 0, 0);
  const end = new Date(year, monthIdx + 1, 0, 23, 59, 59, 999);
  const monthKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const monthLabel = `${MONTH_NAMES_SHORT[monthIdx]} ${year}`;
  return { start, end, monthKey, monthLabel, year, monthIdx };
};

const formatPlanLabel = (sub) => {
  const cycle = String(sub.billingCycle || '').trim().toLowerCase();
  const planName = String(sub.planName || '').trim();
  if (planName) return planName;
  if (cycle === 'monthly') return 'Monthly';
  if (cycle === 'yearly' || cycle === 'annual') return 'Yearly';
  if (cycle === 'quarterly') return 'Quarterly';
  if (cycle === 'free') return 'Free Plan';
  return 'Standard';
};

const formatPaymentStatusLabel = (rawStatus) => {
  const s = String(rawStatus || 'pending').trim().toLowerCase();
  if (s === 'paid' || s === 'completed') return 'Paid';
  if (s === 'not_required' || s === 'free') return 'Free';
  if (s === 'failed') return 'Failed';
  if (s === 'cancelled' || s === 'canceled') return 'Cancelled';
  return 'Pending';
};

const formatGrowthLabel = (currentVolume, previousVolume) => {
  const curr = Number(currentVolume || 0);
  const prev = Number(previousVolume || 0);

  if (prev <= 0) {
    if (curr <= 0) return { growthPercentage: 0, growth: '0%' };
    return { growthPercentage: 100, growth: '+100%' };
  }

  const rawPct = ((curr - prev) / prev) * 100;
  const rounded = Number(rawPct.toFixed(2));
  const prefix = rounded > 0 ? '+' : '';
  return {
    growthPercentage: rounded,
    growth: `${prefix}${rounded}%`,
  };
};

const buildPeriodWindows = (periodParam = '30d', monthParam = '') => {
  const monthRange = parseMonthRange(monthParam);
  if (monthRange) {
    const prevMonthStart = new Date(monthRange.year, monthRange.monthIdx - 1, 1, 0, 0, 0, 0);
    const prevMonthEnd = new Date(monthRange.year, monthRange.monthIdx, 0, 23, 59, 59, 999);
    return {
      period: monthRange.monthKey,
      currentStart: monthRange.start,
      currentEnd: monthRange.end,
      previousStart: prevMonthStart,
      previousEnd: prevMonthEnd,
    };
  }

  const normalized = String(periodParam || '30d').trim().toLowerCase();
  if (normalized === 'all') {
    return {
      period: 'all',
      currentStart: null,
      currentEnd: null,
      previousStart: null,
      previousEnd: null,
    };
  }

  const daysMap = { '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
  const days = daysMap[normalized] || 30;
  const now = new Date();
  const currentEnd = new Date(now);
  currentEnd.setHours(23, 59, 59, 999);

  const currentStart = new Date(currentEnd);
  currentStart.setDate(currentStart.getDate() - (days - 1));
  currentStart.setHours(0, 0, 0, 0);

  const previousEnd = new Date(currentStart.getTime() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setDate(previousStart.getDate() - (days - 1));
  previousStart.setHours(0, 0, 0, 0);

  return {
    period: daysMap[normalized] ? normalized : '30d',
    currentStart,
    currentEnd,
    previousStart,
    previousEnd,
  };
};

// @desc    Get month-wise subscription revenue details
// @route   GET /api/admin/reports/subscription-revenue
// @access  Private / Super Admin
const getSubscriptionRevenueReport = async (req, res) => {
  try {
    const { month = '', paymentStatus = 'all', search = '' } = req.query || {};
    const monthRange = parseMonthRange(month);

    const pipeline = [
      { $match: { _id: { $ne: 3 } } },
      {
        $addFields: {
          effectiveDate: { $ifNull: ['$createdAt', '$startDate'] },
        },
      },
      {
        $lookup: {
          from: User.collection.name,
          localField: 'user',
          foreignField: '_id',
          as: 'vendor',
        },
      },
      { $unwind: '$vendor' },
      {
        $match: {
          'vendor.role': { $ne: 'super_admin' },
        },
      },
      { $sort: { effectiveDate: -1, _id: -1 } },
    ];

    const allSubs = await Subscription.aggregate(pipeline);

    const normalizeSubRow = (sub) => {
      const { monthKey, monthLabel } = getYearMonthIST(sub.effectiveDate || Date.now());

      const vendorName =
        sub.vendor?.ownerName || sub.vendor?.name || sub.vendor?.username || 'Vendor';
      const shopName = sub.vendor?.shopName || '—';
      const revenue = Number(sub.amount ?? sub.price ?? 0) || 0;
      const paymentStatusLabel = formatPaymentStatusLabel(sub.paymentStatus);

      return {
        _id: sub._id,
        subscriptionId: sub._id,
        vendorId: sub.vendor?._id ?? sub.user,
        vendorName,
        shopName,
        plan: formatPlanLabel(sub),
        planName: sub.planName || formatPlanLabel(sub),
        billingCycle: sub.billingCycle || '',
        revenue,
        paymentStatus: paymentStatusLabel,
        rawPaymentStatus: sub.paymentStatus || 'pending',
        status: sub.status || 'pending',
        month: monthKey,
        monthLabel,
      };
    };

    const normalizedAll = allSubs.map(normalizeSubRow);

    // Build 6-month trend ending at the selected month (or current IST month)
    const nowIST = getYearMonthIST(new Date());
    const anchorYear = monthRange ? monthRange.year : nowIST.year;
    const anchorMonthIdx = monthRange ? monthRange.monthIdx : nowIST.monthIdx;
    const monthlyTrend = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(anchorYear, anchorMonthIdx - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = `${MONTH_NAMES_SHORT[d.getMonth()]} ${d.getFullYear()}`;
      const monthRows = normalizedAll.filter((r) => r.month === key);
      const paidMonthRevenue = monthRows
        .filter((r) => r.paymentStatus === 'Paid')
        .reduce((sum, r) => sum + r.revenue, 0);
      const totalMonthRevenue = monthRows.reduce((sum, r) => sum + r.revenue, 0);
      monthlyTrend.push({
        month: MONTH_NAMES_SHORT[d.getMonth()],
        monthKey: key,
        monthLabel: label,
        revenue: paidMonthRevenue > 0 ? paidMonthRevenue : totalMonthRevenue,
        subscriptionsCount: monthRows.length,
      });
    }

    const searchLower = String(search || '').trim().toLowerCase();
    const statusLower = String(paymentStatus || 'all').trim().toLowerCase();

    const filteredRows = normalizedAll
      .filter((row) => {
        if (monthRange && row.month !== monthRange.monthKey) return false;
        if (statusLower !== 'all' && row.paymentStatus.toLowerCase() !== statusLower) return false;
        if (searchLower) {
          const hay = `${row.vendorName} ${row.shopName} ${row.plan} ${row.paymentStatus}`.toLowerCase();
          if (!hay.includes(searchLower)) return false;
        }
        return true;
      });

    const totalRevenue = filteredRows.reduce((sum, r) => sum + r.revenue, 0);
    const paidRevenue = filteredRows
      .filter((r) => r.paymentStatus === 'Paid')
      .reduce((sum, r) => sum + r.revenue, 0);
    const paidSubscriptions = filteredRows.filter((r) => r.paymentStatus === 'Paid').length;

    res.status(200).json({
      success: true,
      month: monthRange ? monthRange.monthKey : 'all',
      monthLabel: monthRange ? monthRange.monthLabel : 'All Months',
      summary: {
        totalRevenue,
        paidRevenue,
        pendingRevenue: Math.max(0, totalRevenue - paidRevenue),
        totalSubscriptions: filteredRows.length,
        paidSubscriptions,
      },
      monthlyTrend,
      data: filteredRows,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to load subscription revenue report',
      error: error.message,
    });
  }
};

// @desc    Get top performing vendors ranked by volume & entries with period-over-period growth
// @route   GET /api/admin/reports/top-performing-vendors
// @access  Private / Super Admin
const getTopPerformingVendorsReport = async (req, res) => {
  try {
    const { period = '30d', month = '', search = '', limit = 50 } = req.query || {};
    const windows = buildPeriodWindows(period, month);
    const maxLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 50));

    const vendors = await User.find({ role: { $ne: 'super_admin' } })
      .select('_id ownerName name username shopName email isActive')
      .lean();

    const buildAgg = async (Model, extraMatch = {}) => {
      const currentMatch = { ...extraMatch };
      if (windows.currentStart && windows.currentEnd) {
        currentMatch.date = { $gte: windows.currentStart, $lte: windows.currentEnd };
      }

      const currentRowsPromise = Model.aggregate([
        { $match: currentMatch },
        {
          $group: {
            _id: '$userId',
            entries: { $sum: 1 },
            volume: { $sum: '$amount' },
          },
        },
      ]);

      const prevRowsPromise =
        windows.previousStart && windows.previousEnd
          ? Model.aggregate([
              {
                $match: {
                  ...extraMatch,
                  date: { $gte: windows.previousStart, $lte: windows.previousEnd },
                },
              },
              {
                $group: {
                  _id: '$userId',
                  volume: { $sum: '$amount' },
                },
              },
            ])
          : Promise.resolve([]);

      return Promise.all([currentRowsPromise, prevRowsPromise]);
    };

    const [
      [incCurr, incPrev],
      [expCurr, expPrev],
      // Exclude Petrol rows already mirrored into Expense to prevent double counting
      [petCurr, petPrev],
      [savCurr, savPrev],
    ] = await Promise.all([
      buildAgg(Income),
      buildAgg(Expense),
      buildAgg(Petrol, { expenseId: null }),
      buildAgg(Savings),
    ]);

    const vendorStats = new Map();
    const ensureEntry = (userId) => {
      const key = String(userId);
      if (!vendorStats.has(key)) {
        vendorStats.set(key, { entries: 0, currentVolume: 0, previousVolume: 0 });
      }
      return vendorStats.get(key);
    };

    for (const rows of [incCurr, expCurr, petCurr, savCurr]) {
      for (const r of rows) {
        if (r._id === null || r._id === undefined) continue;
        const stat = ensureEntry(r._id);
        stat.entries += Number(r.entries || 0);
        stat.currentVolume += Number(r.volume || 0);
      }
    }

    for (const rows of [incPrev, expPrev, petPrev, savPrev]) {
      for (const r of rows) {
        if (r._id === null || r._id === undefined) continue;
        const stat = ensureEntry(r._id);
        stat.previousVolume += Number(r.volume || 0);
      }
    }

    const searchLower = String(search || '').trim().toLowerCase();

    const combined = vendors
      .map((vendor) => {
        const stat = vendorStats.get(String(vendor._id)) || {
          entries: 0,
          currentVolume: 0,
          previousVolume: 0,
        };
        const vendorName = vendor.ownerName || vendor.name || vendor.username || 'Vendor';
        const shopName = vendor.shopName || '—';
        const { growthPercentage, growth } = formatGrowthLabel(
          stat.currentVolume,
          stat.previousVolume
        );

        return {
          vendorId: vendor._id,
          shopName,
          vendorName,
          totalEntries: stat.entries,
          totalVolume: Math.round(stat.currentVolume * 100) / 100,
          previousVolume: Math.round(stat.previousVolume * 100) / 100,
          growthPercentage,
          growth,
        };
      })
      .filter((v) => {
        if (searchLower) {
          const hay = `${v.shopName} ${v.vendorName}`.toLowerCase();
          if (!hay.includes(searchLower)) return false;
        }
        return v.totalEntries > 0 || v.totalVolume > 0;
      })
      .sort((a, b) => {
        if (b.totalVolume !== a.totalVolume) return b.totalVolume - a.totalVolume;
        return b.totalEntries - a.totalEntries;
      })
      .slice(0, maxLimit)
      .map((item, idx) => ({
        rank: idx + 1,
        ...item,
      }));

    const totalVolume = combined.reduce((sum, v) => sum + v.totalVolume, 0);
    const totalEntries = combined.reduce((sum, v) => sum + v.totalEntries, 0);

    res.status(200).json({
      success: true,
      period: windows.period,
      summary: {
        totalVendors: combined.length,
        totalEntries,
        totalVolume,
        topVendor: combined[0] || null,
      },
      data: combined,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to load top performing vendors report',
      error: error.message,
    });
  }
};

module.exports = {
  getSubscriptionRevenueReport,
  getTopPerformingVendorsReport,
  formatGrowthLabel,
  parseMonthRange,
};
