const crypto = require('crypto');

const API_BASE_URL = 'https://api.vercel.com/v1/query/web-analytics';
const CACHE_TTL_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 1000;
const MAX_AGGREGATE_LIMIT = 100;
const TIME_ZONE = 'Asia/Kolkata';
const responseCache = new Map();
const inFlightRequests = new Map();

const createError = (message, statusCode, code, details = {}) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  Object.assign(error, details);
  return error;
};

const getConfig = () => {
  const accessToken = String(process.env.VERCEL_ACCESS_TOKEN || '').trim();
  const projectId = String(process.env.VERCEL_PROJECT_ID || '').trim();
  const teamId = String(process.env.VERCEL_TEAM_ID || '').trim();
  const missing = [];

  if (!accessToken) missing.push('VERCEL_ACCESS_TOKEN');
  if (!projectId) missing.push('VERCEL_PROJECT_ID');

  if (missing.length) {
    throw createError(
      `Vercel Web Analytics is not configured. Set ${missing.join(' and ')}.`,
      503,
      'CONFIGURATION_ERROR'
    );
  }

  return { accessToken, projectId, teamId };
};

const getLocalDate = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = {};
  parts.forEach((part) => {
    values[part.type] = part.value;
  });
  return `${values.year}-${values.month}-${values.day}`;
};

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const shiftDate = (value, days) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
};

const dateBoundary = (date, endOfDay = false) =>
  `${date}T${endOfDay ? '23:59:59.999' : '00:00:00'}+05:30`;

const parseDateRange = (query = {}, now = new Date()) => {
  const rawRange = String(
    query.range || query.preset || query.period || query.days || ''
  )
    .trim()
    .toLowerCase();
  const rawStart = String(query.startDate || '').trim();
  const rawEnd = String(query.endDate || '').trim();
  const today = getLocalDate(now);

  let preset;
  let startDate;
  let endDate;

  if (rawRange === 'custom' || rawStart || rawEnd) {
    if (!rawStart || !rawEnd || !isValidDate(rawStart) || !isValidDate(rawEnd)) {
      throw createError(
        'Invalid custom date range. Provide startDate and endDate in YYYY-MM-DD format.',
        400,
        'VALIDATION_ERROR'
      );
    }
    if (rawStart > rawEnd) {
      throw createError(
        'startDate must be earlier than or equal to endDate.',
        400,
        'VALIDATION_ERROR'
      );
    }
    if (rawEnd > today) {
      throw createError(
        'Date ranges cannot include future dates.',
        400,
        'VALIDATION_ERROR'
      );
    }
    preset = 'custom';
    startDate = rawStart;
    endDate = rawEnd;
  } else {
    const presetMap = {
      today: { name: 'today', days: 1 },
      yesterday: { name: 'yesterday', days: 1, offset: 1 },
      '7': { name: '7d', days: 7 },
      '7d': { name: '7d', days: 7 },
      '7days': { name: '7d', days: 7 },
      '7 days': { name: '7d', days: 7 },
      '30': { name: '30d', days: 30 },
      '30d': { name: '30d', days: 30 },
      '30days': { name: '30d', days: 30 },
      '30 days': { name: '30d', days: 30 },
      '90': { name: '90d', days: 90 },
      '90d': { name: '90d', days: 90 },
      '90days': { name: '90d', days: 90 },
      '90 days': { name: '90d', days: 90 },
      '': { name: '30d', days: 30 },
    };
    const resolved = presetMap[rawRange];
    if (!resolved) {
      throw createError(
        'Invalid date range. Allowed values: today, yesterday, 7, 30, 90, or custom.',
        400,
        'VALIDATION_ERROR'
      );
    }

    preset = resolved.name;
    endDate = resolved.offset ? shiftDate(today, -resolved.offset) : today;
    startDate = shiftDate(endDate, -(resolved.days - 1));
  }

  return {
    preset,
    startDate,
    endDate,
    timezone: TIME_ZONE,
    since: dateBoundary(startDate),
    until: dateBoundary(endDate, true),
    key: `${preset}:${startDate}:${endDate}`,
  };
};

const buildUrl = (resource, params, config) => {
  const url = new URL(`${API_BASE_URL}/${resource}`);
  url.searchParams.set('projectId', config.projectId);
  if (config.teamId) url.searchParams.set('teamId', config.teamId);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  });
  return url;
};

const getRetryAfterSeconds = (headerValue) => {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(headerValue);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
};

const requestJson = async (resource, params = {}, bypassCache = false) => {
  const config = getConfig();
  const url = buildUrl(resource, params, config);
  const tokenHash = crypto
    .createHash('sha256')
    .update(config.accessToken)
    .digest('hex');
  const cacheKey = `${tokenHash}:${url.toString()}`;
  if (!bypassCache) {
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { payload: cached.payload, cached: true };
    }
    if (cached) responseCache.delete(cacheKey);
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timeout);
      if (error && error.name === 'AbortError') {
        throw createError(
          'The Vercel Web Analytics request timed out. Please try again.',
          504,
          'UPSTREAM_TIMEOUT'
        );
      }
      throw createError(
        'Unable to reach the Vercel Web Analytics API.',
        502,
        'UPSTREAM_UNAVAILABLE'
      );
    }

    if (!response.ok) {
      clearTimeout(timeout);
      throw createError(
        'The Vercel Web Analytics API request failed.',
        response.status,
        'VERCEL_API_ERROR',
        {
          retryAfterSeconds:
            response.status === 429
              ? getRetryAfterSeconds(response.headers.get('retry-after'))
              : undefined,
        }
      );
    }

    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        throw createError(
          'The Vercel Web Analytics request timed out. Please try again.',
          504,
          'UPSTREAM_TIMEOUT'
        );
      }
      throw createError(
        'The Vercel Web Analytics API returned an invalid response.',
        502,
        'INVALID_UPSTREAM_RESPONSE'
      );
    }
    clearTimeout(timeout);

    responseCache.set(cacheKey, {
      payload,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    if (responseCache.size > 500) {
      for (const [key, entry] of responseCache.entries()) {
        if (entry.expiresAt <= Date.now()) responseCache.delete(key);
      }
      while (responseCache.size > 500) {
        responseCache.delete(responseCache.keys().next().value);
      }
    }
    return { payload, cached: false };
  })();

  inFlightRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
};

const validateMetric = (value, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw createError(
      `The Vercel Web Analytics response did not contain a valid ${name} value.`,
      502,
      'INVALID_UPSTREAM_RESPONSE'
    );
  }
  return value;
};

const validateDimension = (value, name) => {
  if (typeof value !== 'string' || value.length === 0) {
    throw createError(
      `The Vercel Web Analytics response did not contain a valid ${name} value.`,
      502,
      'INVALID_UPSTREAM_RESPONSE'
    );
  }
  return value;
};

const getCount = async (dataset, dateRange, bypassCache = false) => {
  const { payload, cached } = await requestJson(`${dataset}/count`, {
    since: dateRange.since,
    until: dateRange.until,
  }, bypassCache);
  if (!payload || !payload.data || typeof payload.data !== 'object') {
    throw createError(
      'The Vercel Web Analytics API returned an invalid count response.',
      502,
      'INVALID_UPSTREAM_RESPONSE'
    );
  }
  const metricName = dataset === 'visits' ? 'pageviews' : 'count';
  return {
    cached,
    [metricName]: validateMetric(payload.data[metricName], metricName),
    visitors: validateMetric(payload.data.visitors, 'visitors'),
  };
};

const getAggregate = async (dataset, dimension, dateRange, bypassCache = false) => {
  const { payload, cached } = await requestJson(`${dataset}/aggregate`, {
    since: dateRange.since,
    until: dateRange.until,
    by: dimension,
    limit: MAX_AGGREGATE_LIMIT,
  }, bypassCache);
  if (!payload || !Array.isArray(payload.data)) {
    throw createError(
      'The Vercel Web Analytics API returned an invalid aggregate response.',
      502,
      'INVALID_UPSTREAM_RESPONSE'
    );
  }
  return { rows: payload.data, cached };
};

const paginateRows = (rows, page, limit) => {
  const total = rows.length;
  const totalPage = Math.ceil(total / limit) || 1;
  const currentPage = Math.min(Math.max(1, page), totalPage);
  const start = (currentPage - 1) * limit;
  return {
    items: rows.slice(start, start + limit),
    pagination: {
      total_items: total,
      total_page: totalPage,
      current_page: currentPage,
      item_per_page: limit,
      has_more: currentPage < totalPage,
    },
  };
};

const pageOptions = ({ page = 1, limit = 20, search = '' } = {}) => ({
  page: Math.max(1, Number(page) || 1),
  limit: Math.min(MAX_AGGREGATE_LIMIT, Math.max(1, Number(limit) || 20)),
  search: String(search || '').trim().toLowerCase(),
});

const paginateFiltered = (rows, options, matches) => {
  const filtered = options.search
    ? rows.filter((row) => matches(row, options.search))
    : rows;
  return paginateRows(filtered, options.page, options.limit);
};

const resultCacheMeta = (results) => ({
  cached: results.every((result) => result.cached),
  cacheTtlSeconds: CACHE_TTL_MS / 1000,
});

const getOverview = async (dateRange, options = {}) => {
  const [totals, dailyResult] = await Promise.all([
    getCount('visits', dateRange, options.bypassCache),
    getAggregate('visits', 'day', dateRange, options.bypassCache),
  ]);
  const daily = dailyResult.rows.map((row) => {
    const timestamp = new Date(row.timestamp);
    if (
      typeof row.timestamp !== 'string' ||
      Number.isNaN(timestamp.getTime())
    ) {
      throw createError(
        'The Vercel Web Analytics response did not contain a valid daily timestamp.',
        502,
        'INVALID_UPSTREAM_RESPONSE'
      );
    }
    return {
      date: getLocalDate(timestamp),
      pageViews: validateMetric(row.pageviews, 'pageviews'),
      visitors: validateMetric(row.visitors, 'visitors'),
    };
  });
  return {
    data: {
      summary: {
        pageViews: totals.pageviews,
        visitors: totals.visitors,
        totalVisitors: totals.visitors,
      },
      daily,
      trend: daily,
    },
    meta: resultCacheMeta([totals, dailyResult]),
    unavailableMetrics: [
      'sessions',
      'bounceRate',
      'averageEngagementTime',
      'averageSessionDuration',
      'engagementTime',
      'engagementRate',
      'newUsers',
      'activeUsers',
    ],
  };
};

const getPages = async (dateRange, options = {}) => {
  const result = await getAggregate(
    'visits',
    'requestPath',
    dateRange,
    options.bypassCache
  );
  const rows = result.rows.map((row) => ({
    pagePath: validateDimension(row.requestPath || row.route, 'requestPath'),
    pageViews: validateMetric(row.pageviews, 'pageviews'),
    visitors: validateMetric(row.visitors, 'visitors'),
  }));
  const pagination = paginateFiltered(rows, pageOptions(options), (row, search) =>
    row.pagePath.toLowerCase().includes(search)
  );
  return {
    data: pagination.items,
    pagination: pagination.pagination,
    meta: resultCacheMeta([result]),
    unavailableMetrics: ['pageTitle', 'engagementTime'],
  };
};

const getEvents = async (dateRange, options = {}) => {
  const [totals, aggregate] = await Promise.all([
    getCount('events', dateRange, options.bypassCache),
    getAggregate('events', 'eventName', dateRange, options.bypassCache),
  ]);
  const events = aggregate.rows.map((row) => ({
    eventName: validateDimension(row.eventName, 'eventName'),
    eventCount: validateMetric(row.count, 'count'),
    visitors: validateMetric(row.visitors, 'visitors'),
    aggregated: row.eventName === 'Others',
  }));
  const includesOtherEvents = events.some((event) => event.aggregated);
  const pagination = paginateFiltered(events, pageOptions(options), (row, search) =>
    row.eventName.toLowerCase().includes(search)
  );
  return {
    data: {
      summary: {
        totalEvents: totals.count,
        visitors: totals.visitors,
        uniqueEventTypes: includesOtherEvents ? null : events.length,
      },
      events: pagination.items,
    },
    pagination: pagination.pagination,
    meta: resultCacheMeta([totals, aggregate]),
    unavailableMetrics: [
      'buttonClickTotals',
      ...(includesOtherEvents ? ['uniqueEventTypes'] : []),
    ],
  };
};

const getTraffic = async (dateRange, options = {}) => {
  const result = await getAggregate(
    'visits',
    'referrerHostname',
    dateRange,
    options.bypassCache
  );
  const rows = result.rows.map((row) => ({
    referrerHostname: row.referrerHostname || null,
    pageViews: validateMetric(row.pageviews, 'pageviews'),
    visitors: validateMetric(row.visitors, 'visitors'),
  }));
  const pagination = paginateFiltered(rows, pageOptions(options), (row, search) =>
    String(row.referrerHostname || '').toLowerCase().includes(search)
  );
  return {
    data: pagination.items,
    pagination: pagination.pagination,
    meta: resultCacheMeta([result]),
    unavailableMetrics: ['campaigns', 'sessions', 'channelGroups'],
  };
};

const getAudience = async (dateRange, options = {}) => {
  const dimensions = ['country', 'deviceType', 'browserName', 'osName'];
  const results = await Promise.all(
    dimensions.map((dimension) =>
      getAggregate('visits', dimension, dateRange, options.bypassCache)
    )
  );
  const data = {};
  dimensions.forEach((dimension, index) => {
    const result = results[index];
    const rows = result.rows.map((row) => ({
      [dimension]: row[dimension] || null,
      pageViews: validateMetric(row.pageviews, 'pageviews'),
      visitors: validateMetric(row.visitors, 'visitors'),
    }));
    const dataKey = {
      country: 'countries',
      deviceType: 'devices',
      browserName: 'browsers',
      osName: 'operatingSystems',
    }[dimension];
    data[dataKey] = paginateRows(
      rows,
      pageOptions(options).page,
      pageOptions(options).limit
    ).items;
  });
  const pagination = paginateRows(
    results[0].rows,
    pageOptions(options).page,
    pageOptions(options).limit
  ).pagination;
  return {
    data,
    pagination,
    meta: resultCacheMeta(results),
    unavailableMetrics: ['city'],
  };
};

const getNavigation = async (dateRange, options = {}) => {
  const result = await getAggregate(
    'visits',
    'requestPath',
    dateRange,
    options.bypassCache
  );
  const rows = result.rows.map((row) => ({
    pagePath: validateDimension(row.requestPath || row.route, 'requestPath'),
    pageViews: validateMetric(row.pageviews, 'pageviews'),
    visitors: validateMetric(row.visitors, 'visitors'),
  }));
  const pagination = paginateFiltered(rows, pageOptions(options), (row, search) =>
    row.pagePath.toLowerCase().includes(search)
  );
  return {
    data: { pages: pagination.items },
    pagination: pagination.pagination,
    meta: resultCacheMeta([result]),
    unavailableMetrics: ['entryPages', 'exitPages', 'sequentialNavigationFlows'],
  };
};

const getRealtime = () => ({
  supported: false,
  data: null,
  unavailableMetrics: ['activeUsers', 'activePages', 'locations', 'devices'],
});

module.exports = {
  CACHE_TTL_MS,
  API_BASE_URL,
  TIME_ZONE,
  getConfig,
  parseDateRange,
  getOverview,
  getPages,
  getEvents,
  getTraffic,
  getAudience,
  getNavigation,
  getRealtime,
};
