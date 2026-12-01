const vercelAnalyticsService = require('../services/vercelAnalyticsService');
const { getPaginationParams } = require('../utils/paginationHelper');

const SOURCE = 'vercel_web_analytics';

const handleAnalyticsError = (res, error, dateRange = null) => {
  const isConfigurationError = error?.code === 'CONFIGURATION_ERROR';
  const isValidationError = error?.code === 'VALIDATION_ERROR';
  const isRateLimited = error?.statusCode === 429;
  const isReportingWindowError = error?.statusCode === 410;
  const isAuthError = error?.statusCode === 401 || error?.statusCode === 403;
  const statusCode = isValidationError
    ? 400
    : isConfigurationError
    ? 503
    : isRateLimited
    ? 503
    : 502;

  if (!isValidationError && !isConfigurationError) {
    console.error('[Vercel Web Analytics Error]', {
      code: error?.code || 'UPSTREAM_ERROR',
      upstreamStatus: error?.statusCode || null,
    });
  }

  const message = isConfigurationError
    ? error.message
    : isValidationError
    ? error.message
    : isRateLimited
    ? 'Vercel Web Analytics is rate limited. Please retry after the indicated delay.'
    : isReportingWindowError
    ? 'The selected date range exceeds the reporting window available for this Vercel plan.'
    : isAuthError
    ? 'Vercel Web Analytics rejected the configured credentials or project access.'
    : error?.code === 'UPSTREAM_TIMEOUT'
    ? 'Vercel Web Analytics did not respond before the request timed out.'
    : error?.code === 'INVALID_UPSTREAM_RESPONSE'
    ? 'Vercel Web Analytics returned an unexpected response.'
    : 'Unable to fetch analytics from Vercel Web Analytics. Check project access and reporting-window availability.';

  const response = {
    success: false,
    source: SOURCE,
    configured: !isConfigurationError,
    status: isValidationError
      ? 'validation_error'
      : isConfigurationError
      ? 'configuration_error'
      : isRateLimited
      ? 'rate_limited'
      : isReportingWindowError
      ? 'reporting_window_exceeded'
      : isAuthError
      ? 'upstream_auth_error'
      : 'vercel_error',
    message,
    data: null,
    unavailableMetrics: [],
  };
  if (dateRange) {
    response.dateRange = {
      preset: dateRange.preset,
      startDate: dateRange.startDate,
      endDate: dateRange.endDate,
      timezone: dateRange.timezone,
    };
  }
  if (Number.isFinite(error?.retryAfterSeconds)) {
    response.retryAfterSeconds = error.retryAfterSeconds;
  }
  return res.status(statusCode).json(response);
};

const dateRangeResponse = (dateRange) => ({
  preset: dateRange.preset,
  startDate: dateRange.startDate,
  endDate: dateRange.endDate,
  timezone: dateRange.timezone,
});

const sendAnalytics = (res, result, dateRange, successMessage, emptyMessage) => {
  const hasData = (value) => {
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === 'object') {
      return Object.values(value).some((entry) => hasData(entry));
    }
    return typeof value === 'number' && value > 0;
  };
  const dataAvailable = hasData(result.data);
  return res.status(200).json({
    success: true,
    source: SOURCE,
    configured: true,
    status: dataAvailable ? 'ok' : 'empty',
    message: dataAvailable ? successMessage : emptyMessage,
    dateRange: dateRangeResponse(dateRange),
    unavailableMetrics: result.unavailableMetrics || [],
    ...(result.meta ? { meta: result.meta } : {}),
    ...(result.pagination ? { pagination: result.pagination } : {}),
    data: result.data,
  });
};

const getOptions = (req) => {
  const { page, limit } = getPaginationParams(req.query, 20);
  return {
    page,
    limit,
    search: req.query?.search || '',
  };
};

const isBypassCache = (req) =>
  String(req.query?.refresh || '').toLowerCase() === 'true';

const handleDateRangeEndpoint = (method, successMessage, emptyMessage) => async (req, res) => {
  let dateRange;
  try {
    dateRange = vercelAnalyticsService.parseDateRange(req.query);
    const options = getOptions(req);
    const result = await vercelAnalyticsService[method](dateRange, {
      ...options,
      bypassCache: isBypassCache(req),
    });
    return sendAnalytics(res, result, dateRange, successMessage, emptyMessage);
  } catch (error) {
    return handleAnalyticsError(res, error, dateRange);
  }
};

const getAnalyticsOverview = handleDateRangeEndpoint(
  'getOverview',
  'Vercel Web Analytics overview fetched successfully.',
  'No visit data found for the selected date range.'
);

const getAnalyticsPages = handleDateRangeEndpoint(
  'getPages',
  'Vercel Web Analytics page data fetched successfully.',
  'No page data found for the selected date range.'
);

const getAnalyticsEvents = handleDateRangeEndpoint(
  'getEvents',
  'Vercel custom event data fetched successfully.',
  'No custom events found for the selected date range.'
);

const getAnalyticsTraffic = handleDateRangeEndpoint(
  'getTraffic',
  'Vercel Web Analytics traffic data fetched successfully.',
  'No referrer data found for the selected date range.'
);

const getAnalyticsAudience = handleDateRangeEndpoint(
  'getAudience',
  'Vercel Web Analytics audience data fetched successfully.',
  'No audience data found for the selected date range.'
);

const getAnalyticsNavigation = handleDateRangeEndpoint(
  'getNavigation',
  'Vercel Web Analytics route data fetched successfully.',
  'No route data found for the selected date range.'
);

const getAnalyticsRealtime = (req, res) => {
  const result = vercelAnalyticsService.getRealtime();
  return res.status(200).json({
    success: true,
    source: SOURCE,
    supported: result.supported,
    status: 'unsupported',
    message:
      'The Vercel Web Analytics REST API does not provide realtime active-user data.',
    data: result.data,
    unavailableMetrics: result.unavailableMetrics,
  });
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
