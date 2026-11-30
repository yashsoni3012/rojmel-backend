const fs = require('fs');
const path = require('path');
const { BetaAnalyticsDataClient } = require('@google-analytics/data');

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const analyticsCache = new Map();

let cachedClient = null;
let cachedConfigSignature = null;

/**
 * Normalize GA4 property ID (accepts "123456789" or "properties/123456789")
 */
const getPropertyId = () => {
  const raw = String(process.env.GA4_PROPERTY_ID || '').trim();
  if (!raw) return '';
  return raw.startsWith('properties/') ? raw.slice('properties/'.length).trim() : raw;
};

/**
 * Parse GA4_SERVICE_ACCOUNT_JSON safely from raw JSON, base64 JSON, or file path.
 * Never logs or returns raw credentials.
 */
const parseServiceAccountCredentials = () => {
  const raw = String(process.env.GA4_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;

  let jsonStr = raw;

  if (!raw.startsWith('{')) {
    const resolvedPath = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
    if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
      jsonStr = fs.readFileSync(resolvedPath, 'utf8');
    } else {
      try {
        const decoded = Buffer.from(raw, 'base64').toString('utf8');
        if (decoded.trim().startsWith('{')) {
          jsonStr = decoded;
        }
      } catch {
        return null;
      }
    }
  }

  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || !parsed.client_email || !parsed.private_key) {
      return null;
    }
    return {
      client_email: String(parsed.client_email),
      private_key: String(parsed.private_key).replace(/\\n/g, '\n'),
    };
  } catch {
    return null;
  }
};

/**
 * Check GA4 configuration status without exposing credentials.
 */
const getConfigStatus = () => {
  const propertyId = getPropertyId();
  const credentials = parseServiceAccountCredentials();

  if (!propertyId || !/^\d+$/.test(propertyId)) {
    return {
      configured: false,
      reason: 'GA4_PROPERTY_ID is missing or invalid. Set numeric GA4_PROPERTY_ID in environment variables.',
    };
  }

  if (!credentials) {
    return {
      configured: false,
      reason: 'GA4_SERVICE_ACCOUNT_JSON is missing or invalid. Set valid service account JSON in environment variables.',
    };
  }

  return {
    configured: true,
    propertyId,
    credentials,
  };
};

/**
 * Get or initialize singleton BetaAnalyticsDataClient.
 */
const getClient = () => {
  const status = getConfigStatus();
  if (!status.configured) {
    return { client: null, ...status };
  }

  const signature = `${status.propertyId}:${status.credentials.client_email}`;
  if (!cachedClient || cachedConfigSignature !== signature) {
    cachedClient = new BetaAnalyticsDataClient({
      credentials: status.credentials,
    });
    cachedConfigSignature = signature;
  }

  return {
    configured: true,
    propertyId: status.propertyId,
    propertyResource: `properties/${status.propertyId}`,
    client: cachedClient,
  };
};

/**
 * Validate YYYY-MM-DD calendar date.
 */
const isValidYMD = (str) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ''))) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

/**
 * Parse and validate date filter query parameters.
 * Supports: today, yesterday, 7/7d/7days, 30/30d/30days, 90/90d/90days, custom (startDate & endDate)
 */
const parseDateRange = (query = {}) => {
  const rawRange = String(query.range || query.preset || query.period || query.days || '').trim().toLowerCase();
  const rawStart = String(query.startDate || '').trim();
  const rawEnd = String(query.endDate || '').trim();

  if (rawRange === 'custom' || (rawStart && rawEnd)) {
    if (!isValidYMD(rawStart) || !isValidYMD(rawEnd)) {
      const err = new Error('Invalid custom date range. Use YYYY-MM-DD format for startDate and endDate.');
      err.statusCode = 400;
      throw err;
    }
    if (rawStart > rawEnd) {
      const err = new Error('startDate must be earlier than or equal to endDate.');
      err.statusCode = 400;
      throw err;
    }
    return {
      preset: 'custom',
      startDate: rawStart,
      endDate: rawEnd,
      key: `custom:${rawStart}:${rawEnd}`,
    };
  }

  if (rawStart || rawEnd) {
    const err = new Error('Both startDate and endDate are required for custom date range.');
    err.statusCode = 400;
    throw err;
  }

  const presetMap = {
    '': { preset: '30d', startDate: '30daysAgo', endDate: 'today' },
    today: { preset: 'today', startDate: 'today', endDate: 'today' },
    yesterday: { preset: 'yesterday', startDate: 'yesterday', endDate: 'yesterday' },
    '7': { preset: '7d', startDate: '7daysAgo', endDate: 'today' },
    '7d': { preset: '7d', startDate: '7daysAgo', endDate: 'today' },
    '7days': { preset: '7d', startDate: '7daysAgo', endDate: 'today' },
    '30': { preset: '30d', startDate: '30daysAgo', endDate: 'today' },
    '30d': { preset: '30d', startDate: '30daysAgo', endDate: 'today' },
    '30days': { preset: '30d', startDate: '30daysAgo', endDate: 'today' },
    '90': { preset: '90d', startDate: '90daysAgo', endDate: 'today' },
    '90d': { preset: '90d', startDate: '90daysAgo', endDate: 'today' },
    '90days': { preset: '90d', startDate: '90daysAgo', endDate: 'today' },
  };

  const resolved = presetMap[rawRange];
  if (!resolved) {
    const err = new Error(
      'Invalid date range. Allowed values: today, yesterday, 7, 30, 90, or custom (with startDate & endDate).'
    );
    err.statusCode = 400;
    throw err;
  }

  return {
    ...resolved,
    key: `${resolved.preset}:${resolved.startDate}:${resolved.endDate}`,
  };
};

/**
 * 5-minute cache wrapper for GA4 queries.
 */
const withCache = async (cacheKey, bypassCache, fetcher) => {
  if (!bypassCache) {
    const entry = analyticsCache.get(cacheKey);
    if (entry && entry.expiresAt > Date.now()) {
      return { value: entry.value, cached: true };
    }
  }

  const value = await fetcher();
  analyticsCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return { value, cached: false };
};

const toNumber = (val) => {
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
};

const toRounded = (val, decimals = 2) => {
  const num = toNumber(val);
  return Number(num.toFixed(decimals));
};

/**
 * Paginate in-memory GA4 result rows cleanly using project standard pagination shape.
 */
const paginateRows = (rows, page, limit) => {
  const total = rows.length;
  const totalPage = Math.ceil(total / limit) || 1;
  const safePage = Math.min(Math.max(1, page), totalPage);
  const start = (safePage - 1) * limit;
  const items = rows.slice(start, start + limit);

  return {
    items,
    pagination: {
      total_items: total,
      total_page: totalPage,
      current_page: safePage,
      item_per_page: limit,
      has_more: safePage < totalPage,
    },
  };
};

const mapReportRows = (response, dimensionNames = [], metricNames = []) => {
  const rows = Array.isArray(response?.rows) ? response.rows : [];
  return rows.map((row) => {
    const item = {};
    dimensionNames.forEach((name, idx) => {
      item[name] = row.dimensionValues?.[idx]?.value ?? '';
    });
    metricNames.forEach((name, idx) => {
      item[name] = toNumber(row.metricValues?.[idx]?.value);
    });
    return item;
  });
};

const formatGaDate = (yyyymmdd) => {
  const str = String(yyyymmdd || '');
  if (str.length !== 8) return str;
  return `${str.slice(0, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}`;
};

/**
 * 1. Overview Report
 */
const getOverview = async (dateRange, bypassCache = false) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `overview:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [totalsResp, trendResp] = await Promise.all([
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'newUsers' },
          { name: 'sessions' },
          { name: 'screenPageViews' },
          { name: 'averageSessionDuration' },
          { name: 'bounceRate' },
          { name: 'engagementRate' },
        ],
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'date' }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'newUsers' },
          { name: 'sessions' },
          { name: 'screenPageViews' },
        ],
        orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
      }),
    ]);

    const metricNames = [
      'totalUsers',
      'activeUsers',
      'newUsers',
      'sessions',
      'screenPageViews',
      'averageSessionDuration',
      'bounceRate',
      'engagementRate',
    ];
    const totalsRow = mapReportRows(totalsResp[0], [], metricNames)[0] || {};
    const trendRows = mapReportRows(
      trendResp[0],
      ['date'],
      ['totalUsers', 'activeUsers', 'newUsers', 'sessions', 'screenPageViews']
    ).map((r) => ({
      date: formatGaDate(r.date),
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      newUsers: r.newUsers,
      sessions: r.sessions,
      pageViews: r.screenPageViews,
    }));

    return {
      summary: {
        totalUsers: totalsRow.totalUsers || 0,
        totalVisitors: totalsRow.totalUsers || 0,
        activeUsers: totalsRow.activeUsers || 0,
        newUsers: totalsRow.newUsers || 0,
        sessions: totalsRow.sessions || 0,
        pageViews: totalsRow.screenPageViews || 0,
        averageSessionDuration: toRounded(totalsRow.averageSessionDuration || 0),
        averageSessionDurationSeconds: toRounded(totalsRow.averageSessionDuration || 0),
        engagementTime: toRounded(totalsRow.averageSessionDuration || 0),
        bounceRate: toRounded((totalsRow.bounceRate || 0) * 100),
        engagementRate: toRounded((totalsRow.engagementRate || 0) * 100),
      },
      daily: trendRows,
      trend: trendRows,
    };
  });

  return { configured: true, cached, data: value };
};

/**
 * 2. Page-wise Report
 */
const getPages = async (dateRange, { page = 1, limit = 20, search = '', bypassCache = false } = {}) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `pages:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [resp] = await ctx.client.runReport({
      property: ctx.propertyResource,
      dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: [
        { name: 'screenPageViews' },
        { name: 'totalUsers' },
        { name: 'activeUsers' },
        { name: 'userEngagementDuration' },
        { name: 'averageSessionDuration' },
      ],
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: 500,
    });

    return mapReportRows(
      resp,
      ['pagePath', 'pageTitle'],
      ['screenPageViews', 'totalUsers', 'activeUsers', 'userEngagementDuration', 'averageSessionDuration']
    ).map((r) => ({
      pagePath: r.pagePath || '/',
      pageTitle: r.pageTitle || '(not set)',
      pageViews: r.screenPageViews,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      engagementTimeSeconds: toRounded(r.userEngagementDuration),
      avgEngagementTimePerUserSeconds:
        r.activeUsers > 0 ? toRounded(r.userEngagementDuration / r.activeUsers) : 0,
      averageSessionDurationSeconds: toRounded(r.averageSessionDuration),
    }));
  });

  const term = String(search || '').trim().toLowerCase();
  const filtered = term
    ? value.filter(
        (r) =>
          r.pagePath.toLowerCase().includes(term) ||
          r.pageTitle.toLowerCase().includes(term)
      )
    : value;

  const paginated = paginateRows(filtered, page, limit);
  return { configured: true, cached, data: paginated.items, pagination: paginated.pagination };
};

/**
 * 3. Events & Button Clicks Report
 */
const getEvents = async (dateRange, { page = 1, limit = 20, search = '', bypassCache = false } = {}) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `events:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [resp] = await ctx.client.runReport({
      property: ctx.propertyResource,
      dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
      dimensions: [{ name: 'eventName' }],
      metrics: [
        { name: 'eventCount' },
        { name: 'totalUsers' },
        { name: 'eventCountPerUser' },
      ],
      orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
      limit: 500,
    });

    const events = mapReportRows(
      resp,
      ['eventName'],
      ['eventCount', 'totalUsers', 'eventCountPerUser']
    ).map((r) => ({
      eventName: r.eventName,
      eventCount: r.eventCount,
      totalUsers: r.totalUsers,
      eventCountPerUser: toRounded(r.eventCountPerUser),
      isClickEvent: /click|button|cta|tap/i.test(r.eventName),
    }));

    const buttonClicks = events.filter((e) => e.isClickEvent);
    const totalEvents = events.reduce((acc, e) => acc + e.eventCount, 0);
    const totalButtonClicks = buttonClicks.reduce((acc, e) => acc + e.eventCount, 0);

    return {
      summary: {
        totalEvents,
        uniqueEventTypes: events.length,
        totalButtonClicks,
      },
      buttonClicks,
      events,
    };
  });

  const term = String(search || '').trim().toLowerCase();
  const filteredEvents = term
    ? value.events.filter((e) => e.eventName.toLowerCase().includes(term))
    : value.events;

  const paginated = paginateRows(filteredEvents, page, limit);
  return {
    configured: true,
    cached,
    data: {
      summary: value.summary,
      buttonClicks: value.buttonClicks,
      events: paginated.items,
    },
    pagination: paginated.pagination,
  };
};

/**
 * 4. Traffic Sources & Campaigns Report
 */
const getTraffic = async (dateRange, { page = 1, limit = 20, search = '', bypassCache = false } = {}) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `traffic:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [resp] = await ctx.client.runReport({
      property: ctx.propertyResource,
      dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
      dimensions: [
        { name: 'sessionSource' },
        { name: 'sessionMedium' },
        { name: 'sessionCampaignName' },
        { name: 'sessionDefaultChannelGroup' },
      ],
      metrics: [
        { name: 'sessions' },
        { name: 'totalUsers' },
        { name: 'activeUsers' },
        { name: 'newUsers' },
        { name: 'engagementRate' },
      ],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 500,
    });

    return mapReportRows(
      resp,
      ['sessionSource', 'sessionMedium', 'sessionCampaignName', 'sessionDefaultChannelGroup'],
      ['sessions', 'totalUsers', 'activeUsers', 'newUsers', 'engagementRate']
    ).map((r) => ({
      source: r.sessionSource || '(direct)',
      medium: r.sessionMedium || '(none)',
      campaign: r.sessionCampaignName || '(not set)',
      channelGroup: r.sessionDefaultChannelGroup || 'Unassigned',
      sessions: r.sessions,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      newUsers: r.newUsers,
      engagementRate: toRounded(r.engagementRate * 100),
    }));
  });

  const term = String(search || '').trim().toLowerCase();
  const filtered = term
    ? value.filter(
        (r) =>
          r.source.toLowerCase().includes(term) ||
          r.medium.toLowerCase().includes(term) ||
          r.campaign.toLowerCase().includes(term) ||
          r.channelGroup.toLowerCase().includes(term)
      )
    : value;

  const paginated = paginateRows(filtered, page, limit);
  return { configured: true, cached, data: paginated.items, pagination: paginated.pagination };
};

/**
 * 5. Audience Report (Country, City, Device, Browser)
 */
const getAudience = async (dateRange, { page = 1, limit = 20, bypassCache = false } = {}) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `audience:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [countryResp, cityResp, deviceResp, browserResp] = await Promise.all([
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'country' }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'sessions' },
        ],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 200,
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'city' }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'sessions' },
        ],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 200,
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'deviceCategory' }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'sessions' },
        ],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 50,
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'browser' }],
        metrics: [
          { name: 'totalUsers' },
          { name: 'activeUsers' },
          { name: 'sessions' },
        ],
        orderBys: [{ metric: { metricName: 'totalUsers' }, desc: true }],
        limit: 100,
      }),
    ]);

    const countries = mapReportRows(
      countryResp[0],
      ['country'],
      ['totalUsers', 'activeUsers', 'sessions']
    ).map((r) => ({
      country: r.country || '(not set)',
      users: r.totalUsers,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      sessions: r.sessions,
    }));

    const cities = mapReportRows(
      cityResp[0],
      ['city'],
      ['totalUsers', 'activeUsers', 'sessions']
    ).map((r) => ({
      city: r.city || '(not set)',
      users: r.totalUsers,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      sessions: r.sessions,
    }));

    const devices = mapReportRows(
      deviceResp[0],
      ['deviceCategory'],
      ['totalUsers', 'activeUsers', 'sessions']
    ).map((r) => ({
      device: r.deviceCategory || '(not set)',
      deviceCategory: r.deviceCategory || '(not set)',
      users: r.totalUsers,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      sessions: r.sessions,
    }));

    const browsers = mapReportRows(
      browserResp[0],
      ['browser'],
      ['totalUsers', 'activeUsers', 'sessions']
    ).map((r) => ({
      browser: r.browser || '(not set)',
      users: r.totalUsers,
      totalUsers: r.totalUsers,
      activeUsers: r.activeUsers,
      sessions: r.sessions,
    }));

    return { countries, cities, devices, browsers };
  });

  const paginatedCountries = paginateRows(value.countries, page, limit);
  return {
    configured: true,
    cached,
    data: {
      countries: paginatedCountries.items,
      cities: value.cities.slice(0, limit),
      devices: value.devices.slice(0, limit),
      browsers: value.browsers.slice(0, limit),
    },
    pagination: paginatedCountries.pagination,
  };
};

/**
 * 6. Navigation Report (Landing Pages, Top/Exit-Candidate Pages, Navigation Paths)
 */
const getNavigation = async (dateRange, { page = 1, limit = 20, bypassCache = false } = {}) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `navigation:${ctx.propertyId}:${dateRange.key}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [landingResp, exitCandidateResp, pathsResp] = await Promise.all([
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'landingPagePlusQueryString' }],
        metrics: [
          { name: 'sessions' },
          { name: 'totalUsers' },
          { name: 'bounceRate' },
          { name: 'averageSessionDuration' },
        ],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 200,
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'pagePath' }],
        metrics: [
          { name: 'screenPageViews' },
          { name: 'sessions' },
          { name: 'bounceRate' },
        ],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 200,
      }),
      ctx.client.runReport({
        property: ctx.propertyResource,
        dateRanges: [{ startDate: dateRange.startDate, endDate: dateRange.endDate }],
        dimensions: [{ name: 'pageReferrer' }, { name: 'pagePath' }],
        metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: 500,
      }),
    ]);

    const landingPages = mapReportRows(
      landingResp[0],
      ['landingPagePlusQueryString'],
      ['sessions', 'totalUsers', 'bounceRate', 'averageSessionDuration']
    ).map((r) => ({
      page: r.landingPagePlusQueryString || '/',
      sessions: r.sessions,
      totalUsers: r.totalUsers,
      bounceRate: toRounded(r.bounceRate * 100),
      averageSessionDurationSeconds: toRounded(r.averageSessionDuration),
    }));

    const exitPages = mapReportRows(
      exitCandidateResp[0],
      ['pagePath'],
      ['screenPageViews', 'sessions', 'bounceRate']
    ).map((r) => ({
      page: r.pagePath || '/',
      pageViews: r.screenPageViews,
      sessions: r.sessions,
      bounceRate: toRounded(r.bounceRate * 100),
    }));

    const navigationPaths = mapReportRows(
      pathsResp[0],
      ['pageReferrer', 'pagePath'],
      ['screenPageViews', 'totalUsers']
    ).map((r) => ({
      fromReferrer: r.pageReferrer || '(direct)',
      toPage: r.pagePath || '/',
      pageViews: r.screenPageViews,
      totalUsers: r.totalUsers,
    }));

    return { landingPages, exitPages, navigationPaths };
  });

  const paginatedPaths = paginateRows(value.navigationPaths, page, limit);
  return {
    configured: true,
    cached,
    data: {
      landingPages: value.landingPages.slice(0, limit),
      exitPages: value.exitPages.slice(0, limit),
      navigationPaths: paginatedPaths.items,
    },
    pagination: paginatedPaths.pagination,
  };
};

/**
 * 7. Realtime Active Users Report
 */
const getRealtime = async (bypassCache = false) => {
  const ctx = getClient();
  if (!ctx.configured) {
    return { configured: false, reason: ctx.reason };
  }

  const cacheKey = `realtime:${ctx.propertyId}`;
  const { value, cached } = await withCache(cacheKey, bypassCache, async () => {
    const [totalResp, pagesResp, geoResp, deviceResp] = await Promise.all([
      ctx.client.runRealtimeReport({
        property: ctx.propertyResource,
        metrics: [{ name: 'activeUsers' }],
      }),
      ctx.client.runRealtimeReport({
        property: ctx.propertyResource,
        dimensions: [{ name: 'unifiedScreenName' }],
        metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
        orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
        limit: 20,
      }),
      ctx.client.runRealtimeReport({
        property: ctx.propertyResource,
        dimensions: [{ name: 'country' }, { name: 'city' }],
        metrics: [{ name: 'activeUsers' }],
        orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
        limit: 20,
      }),
      ctx.client.runRealtimeReport({
        property: ctx.propertyResource,
        dimensions: [{ name: 'deviceCategory' }],
        metrics: [{ name: 'activeUsers' }],
        orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
        limit: 10,
      }),
    ]);

    const totalRow = mapReportRows(totalResp[0], [], ['activeUsers'])[0] || {};
    const activePages = mapReportRows(
      pagesResp[0],
      ['unifiedScreenName'],
      ['activeUsers', 'screenPageViews']
    ).map((r) => ({
      screenName: r.unifiedScreenName || '/',
      activeUsers: r.activeUsers,
      pageViews: r.screenPageViews,
    }));

    const locations = mapReportRows(
      geoResp[0],
      ['country', 'city'],
      ['activeUsers']
    ).map((r) => ({
      country: r.country || '(not set)',
      city: r.city || '(not set)',
      activeUsers: r.activeUsers,
    }));

    const devices = mapReportRows(
      deviceResp[0],
      ['deviceCategory'],
      ['activeUsers']
    ).map((r) => ({
      device: r.deviceCategory || '(not set)',
      activeUsers: r.activeUsers,
    }));

    return {
      activeUsers: totalRow.activeUsers || 0,
      activePages,
      locations,
      devices,
    };
  });

  return { configured: true, cached, data: value };
};

module.exports = {
  CACHE_TTL_MS,
  getConfigStatus,
  parseDateRange,
  getOverview,
  getPages,
  getEvents,
  getTraffic,
  getAudience,
  getNavigation,
  getRealtime,
};
