const ga4Service = require('../services/ga4Service');
const { getPaginationParams } = require('../utils/paginationHelper');

const handleAnalyticsError = (res, error, fallbackMessage) => {
  if (error?.statusCode === 400) {
    return res.status(400).json({
      success: false,
      configured: true,
      status: 'validation_error',
      message: error.message,
    });
  }

  // Never leak credentials or internal stack traces in API responses
  const safeMsg = String(error?.message || fallbackMessage || 'GA4 analytics request failed');
  console.error('[GA4 Analytics Error]:', safeMsg);

  return res.status(502).json({
    success: false,
    configured: true,
    status: 'ga4_error',
    message: 'Unable to fetch analytics from Google Analytics 4. Please verify GA4 property access and configuration.',
  });
};

const sendSetupRequired = (res, emptyData, dateRange = null, reason = '') => {
  const payload = {
    success: true,
    configured: false,
    status: 'setup_required',
    message: reason || 'GA4 analytics is not configured. Set GA4_PROPERTY_ID and GA4_SERVICE_ACCOUNT_JSON.',
    data: emptyData,
  };
  if (dateRange) {
    payload.dateRange = {
      preset: dateRange.preset,
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
    };
  }
  return res.status(200).json(payload);
};

const isBypassCache = (req) => String(req.query?.refresh || '').toLowerCase() === 'true';

// @desc    GA4 Overview metrics & daily trend
// @route   GET /api/admin/analytics/overview
// @access  Private / Super Admin
const getAnalyticsOverview = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const result = await ga4Service.getOverview(dateRange, isBypassCache(req));

    if (!result.configured) {
      return sendSetupRequired(
        res,
        {
          summary: {
            totalUsers: 0,
            totalVisitors: 0,
            activeUsers: 0,
            newUsers: 0,
            sessions: 0,
            pageViews: 0,
            averageSessionDuration: 0,
            averageSessionDurationSeconds: 0,
            engagementTime: 0,
            bounceRate: 0,
            engagementRate: 0,
          },
          daily: [],
          trend: [],
        },
        dateRange,
        result.reason
      );
    }

    const hasData =
      result.data.summary.totalUsers > 0 ||
      result.data.summary.sessions > 0 ||
      result.data.trend.length > 0;

    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 overview fetched successfully'
        : 'No GA4 overview data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 overview');
  }
};

// @desc    GA4 Page-wise views, users, and engagement time
// @route   GET /api/admin/analytics/pages
// @access  Private / Super Admin
const getAnalyticsPages = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const { page, limit } = getPaginationParams(req.query, 20);
    const search = req.query?.search || '';

    const result = await ga4Service.getPages(dateRange, {
      page,
      limit,
      search,
      bypassCache: isBypassCache(req),
    });

    if (!result.configured) {
      return sendSetupRequired(res, [], dateRange, result.reason);
    }

    const hasData = result.data.length > 0;
    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 page analytics fetched successfully'
        : 'No page analytics data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      pagination: result.pagination,
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 page analytics');
  }
};

// @desc    GA4 Event and button click statistics
// @route   GET /api/admin/analytics/events
// @access  Private / Super Admin
const getAnalyticsEvents = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const { page, limit } = getPaginationParams(req.query, 20);
    const search = req.query?.search || '';

    const result = await ga4Service.getEvents(dateRange, {
      page,
      limit,
      search,
      bypassCache: isBypassCache(req),
    });

    if (!result.configured) {
      return sendSetupRequired(
        res,
        {
          summary: { totalEvents: 0, uniqueEventTypes: 0, totalButtonClicks: 0 },
          buttonClicks: [],
          events: [],
        },
        dateRange,
        result.reason
      );
    }

    const hasData = result.data.events.length > 0;
    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 event analytics fetched successfully'
        : 'No event data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      pagination: result.pagination,
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 events');
  }
};

// @desc    GA4 Traffic sources and campaigns
// @route   GET /api/admin/analytics/traffic
// @access  Private / Super Admin
const getAnalyticsTraffic = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const { page, limit } = getPaginationParams(req.query, 20);
    const search = req.query?.search || '';

    const result = await ga4Service.getTraffic(dateRange, {
      page,
      limit,
      search,
      bypassCache: isBypassCache(req),
    });

    if (!result.configured) {
      return sendSetupRequired(res, [], dateRange, result.reason);
    }

    const hasData = result.data.length > 0;
    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 traffic sources fetched successfully'
        : 'No traffic source data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      pagination: result.pagination,
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 traffic sources');
  }
};

// @desc    GA4 Audience (Country, City, Device, Browser)
// @route   GET /api/admin/analytics/audience
// @access  Private / Super Admin
const getAnalyticsAudience = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const { page, limit } = getPaginationParams(req.query, 20);

    const result = await ga4Service.getAudience(dateRange, {
      page,
      limit,
      bypassCache: isBypassCache(req),
    });

    if (!result.configured) {
      return sendSetupRequired(
        res,
        { countries: [], cities: [], devices: [], browsers: [] },
        dateRange,
        result.reason
      );
    }

    const hasData =
      result.data.countries.length > 0 ||
      result.data.cities.length > 0 ||
      result.data.devices.length > 0 ||
      result.data.browsers.length > 0;

    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 audience analytics fetched successfully'
        : 'No audience data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      pagination: result.pagination,
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 audience');
  }
};

// @desc    GA4 Navigation (Landing pages, Exit-candidate pages, Navigation paths)
// @route   GET /api/admin/analytics/navigation
// @access  Private / Super Admin
const getAnalyticsNavigation = async (req, res) => {
  try {
    const dateRange = ga4Service.parseDateRange(req.query);
    const { page, limit } = getPaginationParams(req.query, 20);

    const result = await ga4Service.getNavigation(dateRange, {
      page,
      limit,
      bypassCache: isBypassCache(req),
    });

    if (!result.configured) {
      return sendSetupRequired(
        res,
        { landingPages: [], exitPages: [], navigationPaths: [] },
        dateRange,
        result.reason
      );
    }

    const hasData =
      result.data.landingPages.length > 0 ||
      result.data.exitPages.length > 0 ||
      result.data.navigationPaths.length > 0;

    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 navigation analytics fetched successfully'
        : 'No navigation data found for the selected date range',
      dateRange: {
        preset: dateRange.preset,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
      },
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      pagination: result.pagination,
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 navigation analytics');
  }
};

// @desc    GA4 Realtime active users
// @route   GET /api/admin/analytics/realtime
// @access  Private / Super Admin
const getAnalyticsRealtime = async (req, res) => {
  try {
    const result = await ga4Service.getRealtime(isBypassCache(req));

    if (!result.configured) {
      return sendSetupRequired(
        res,
        { activeUsers: 0, activePages: [], locations: [], devices: [] },
        null,
        result.reason
      );
    }

    const hasData =
      result.data.activeUsers > 0 || result.data.activePages.length > 0;

    return res.status(200).json({
      success: true,
      configured: true,
      status: hasData ? 'ok' : 'empty',
      message: hasData
        ? 'GA4 realtime active users fetched successfully'
        : 'No realtime active users right now',
      meta: {
        cached: result.cached,
        cacheTtlSeconds: 300,
      },
      data: result.data,
    });
  } catch (error) {
    return handleAnalyticsError(res, error, 'Failed to fetch GA4 realtime analytics');
  }
};

module.exports = {
  getAnalyticsOverview,
  getAnalyticsPages,
  getAnalyticsEvents,
  getAnalyticsTraffic,
  getAnalyticsAudience,
  getAnalyticsNavigation,
  getAnalyticsRealtime,
};
