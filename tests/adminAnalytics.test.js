const test = require('node:test');
const assert = require('node:assert/strict');
const analyticsService = require('../services/vercelAnalyticsService');
const controller = require('../controllers/adminAnalyticsController');

const endpointHandlers = {
  overview: controller.getAnalyticsOverview,
  pages: controller.getAnalyticsPages,
  events: controller.getAnalyticsEvents,
  traffic: controller.getAnalyticsTraffic,
  audience: controller.getAnalyticsAudience,
  navigation: controller.getAnalyticsNavigation,
  realtime: controller.getAnalyticsRealtime,
};

const originalFetch = global.fetch;
const originalEnvironment = {
  VERCEL_ACCESS_TOKEN: process.env.VERCEL_ACCESS_TOKEN,
  VERCEL_PROJECT_ID: process.env.VERCEL_PROJECT_ID,
  VERCEL_TEAM_ID: process.env.VERCEL_TEAM_ID,
};

const withConfig = () => {
  process.env.VERCEL_ACCESS_TOKEN = 'test-token-never-return-this';
  process.env.VERCEL_PROJECT_ID = 'prj_test';
  process.env.VERCEL_TEAM_ID = 'team_test';
};

const createResponse = (status, payload, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  json: async () => payload,
});

const payloadFor = (url) => {
  const dimension = url.searchParams.get('by');
  if (url.pathname.endsWith('/visits/count')) {
    return { data: { pageviews: 42, visitors: 17 } };
  }
  if (url.pathname.endsWith('/events/count')) {
    return { data: { count: 6, visitors: 4 } };
  }
  if (url.pathname.endsWith('/events/aggregate')) {
    return {
      data: [
        { eventName: 'signup', count: 6, visitors: 4 },
      ],
    };
  }
  if (url.pathname.endsWith('/visits/aggregate') && dimension === 'day') {
    return {
      data: [
        {
          timestamp: '2026-07-02T00:00:00.000Z',
          pageviews: 42,
          visitors: 17,
        },
      ],
    };
  }
  if (url.pathname.endsWith('/visits/aggregate')) {
    const item = {
      country: { country: 'IN' },
      deviceType: { deviceType: 'desktop' },
      browserName: { browserName: 'Chrome' },
      osName: { osName: 'Linux' },
      requestPath: { requestPath: '/dashboard' },
      referrerHostname: { referrerHostname: 'example.com' },
    }[dimension];
    return {
      data: [
        { ...item, pageviews: 42, visitors: 17 },
      ],
    };
  }
  throw new Error(`Unexpected Vercel endpoint: ${url.pathname}`);
};

const invoke = async (handler, query = {}) => {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await handler({ query }, res);
  return res;
};

test.beforeEach(() => {
  withConfig();
  global.fetch = async (input) =>
    createResponse(200, payloadFor(new URL(input)));
});

test.after(() => {
  global.fetch = originalFetch;
  Object.entries(originalEnvironment).forEach(([name, value]) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  });
});

test('all seven existing analytics handlers return Vercel response contracts', async () => {
  const overview = await invoke(endpointHandlers.overview, { range: 'today', refresh: 'true' });
  assert.equal(overview.statusCode, 200);
  assert.equal(overview.body.source, 'vercel_web_analytics');
  assert.deepEqual(overview.body.data.summary, {
    pageViews: 42,
    visitors: 17,
    totalVisitors: 17,
  });
  assert.ok(overview.body.unavailableMetrics.includes('sessions'));

  const pages = await invoke(endpointHandlers.pages, { range: 'today', refresh: 'true' });
  assert.equal(pages.body.data[0].pagePath, '/dashboard');
  assert.equal(pages.body.data[0].pageViews, 42);
  assert.equal(pages.body.data[0].visitors, 17);

  const events = await invoke(endpointHandlers.events, { range: 'today', refresh: 'true' });
  assert.deepEqual(events.body.data.events[0], {
    eventName: 'signup',
    eventCount: 6,
    visitors: 4,
    aggregated: false,
  });
  assert.equal(events.body.data.summary.totalEvents, 6);
  assert.equal(events.body.data.summary.uniqueEventTypes, 1);

  const traffic = await invoke(endpointHandlers.traffic, { range: 'today', refresh: 'true' });
  assert.equal(traffic.body.data[0].referrerHostname, 'example.com');

  const audience = await invoke(endpointHandlers.audience, { range: 'today', refresh: 'true' });
  assert.equal(audience.body.data.countries[0].country, 'IN');
  assert.equal(audience.body.data.devices[0].deviceType, 'desktop');
  assert.equal(audience.body.data.browsers[0].browserName, 'Chrome');
  assert.equal(audience.body.data.operatingSystems[0].osName, 'Linux');

  const navigation = await invoke(endpointHandlers.navigation, { range: 'today', refresh: 'true' });
  assert.equal(navigation.body.data.pages[0].pagePath, '/dashboard');
  assert.ok(navigation.body.unavailableMetrics.includes('sequentialNavigationFlows'));

  const realtime = await invoke(endpointHandlers.realtime);
  assert.equal(realtime.body.supported, false);
  assert.equal(realtime.body.data, null);
  assert.equal(realtime.body.source, 'vercel_web_analytics');
});

test('date filters use Kolkata boundaries and reject invalid and future dates', () => {
  const range = analyticsService.parseDateRange(
    { range: '7d' },
    new Date('2026-07-01T22:00:00.000Z')
  );
  assert.equal(range.startDate, '2026-06-26');
  assert.equal(range.endDate, '2026-07-02');
  assert.equal(range.timezone, 'Asia/Kolkata');
  assert.equal(range.since, '2026-06-26T00:00:00+05:30');
  assert.equal(range.until, '2026-07-02T23:59:59.999+05:30');

  assert.throws(
    () => analyticsService.parseDateRange({
      range: 'custom',
      startDate: '2026-02-30',
      endDate: '2026-03-01',
    }),
    { code: 'VALIDATION_ERROR' }
  );
  assert.throws(
    () => analyticsService.parseDateRange({
      range: 'custom',
      startDate: '2026-12-02',
      endDate: '2026-12-02',
    }, new Date('2026-12-01T10:00:00Z')),
    { code: 'VALIDATION_ERROR' }
  );
});

test('missing credentials return an explicit configuration error without exposing token', async () => {
  delete process.env.VERCEL_ACCESS_TOKEN;
  delete process.env.VERCEL_PROJECT_ID;
  const response = await invoke(endpointHandlers.overview, { range: 'today' });
  assert.equal(response.statusCode, 503);
  assert.equal(response.body.configured, false);
  assert.match(response.body.message, /VERCEL_ACCESS_TOKEN/);
  assert.doesNotMatch(JSON.stringify(response.body), /test-token-never-return-this/);
});

test('invalid request dates are rejected before calling Vercel', async () => {
  let called = false;
  global.fetch = async () => {
    called = true;
    return createResponse(200, {});
  };
  const response = await invoke(endpointHandlers.pages, {
    range: 'custom',
    startDate: 'not-a-date',
    endDate: '2026-12-01',
  });
  assert.equal(response.statusCode, 400);
  assert.equal(called, false);
});

test('empty Vercel custom-event data is represented as an empty state', async () => {
  global.fetch = async (input) => {
    const url = new URL(input);
    return createResponse(
      200,
      url.pathname.endsWith('/events/count')
        ? { data: { count: 0, visitors: 0 } }
        : { data: [] }
    );
  };
  const response = await invoke(endpointHandlers.events, {
    range: 'today',
    refresh: 'true',
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.status, 'empty');
  assert.deepEqual(response.body.data.events, []);
  assert.equal(response.body.data.summary.totalEvents, 0);
});

test('malformed aggregate rows do not become success-shaped fallback data', async () => {
  global.fetch = async () =>
    createResponse(200, {
      data: [{ pageviews: '', visitors: 1 }],
    });
  const response = await invoke(endpointHandlers.pages, {
    range: 'today',
    refresh: 'true',
  });
  assert.equal(response.statusCode, 502);
  assert.equal(response.body.success, false);
  assert.equal(response.body.status, 'vercel_error');
});

test('Vercel authentication, permission, rate-limit and server failures are safe', async () => {
  for (const upstreamStatus of [401, 403, 410, 429, 500, 503]) {
    global.fetch = async () =>
      createResponse(
        upstreamStatus,
        { error: 'sensitive upstream response containing test-token-never-return-this' },
        upstreamStatus === 429 ? { 'retry-after': '12' } : {}
      );
    const response = await invoke(endpointHandlers.traffic, {
      range: 'today',
      refresh: 'true',
    });
    assert.equal(response.statusCode, upstreamStatus === 429 ? 503 : 502);
    assert.equal(response.body.success, false);
    assert.doesNotMatch(JSON.stringify(response.body), /test-token-never-return-this/);
    if (upstreamStatus === 429) {
      assert.equal(response.body.status, 'rate_limited');
      assert.equal(response.body.retryAfterSeconds, 12);
    }
    if (upstreamStatus === 401 || upstreamStatus === 403) {
      assert.equal(response.body.status, 'upstream_auth_error');
    }
    if (upstreamStatus === 410) {
      assert.equal(response.body.status, 'reporting_window_exceeded');
    }
  }
});

test('official API request includes bearer auth, project and optional team scope', async () => {
  let requestUrl;
  let requestOptions;
  global.fetch = async (input, options) => {
    requestUrl = new URL(input);
    requestOptions = options;
    return createResponse(200, {
      data: [{ requestPath: '/dashboard', pageviews: 42, visitors: 17 }],
    });
  };
  const response = await invoke(endpointHandlers.pages, {
    range: 'today',
    refresh: 'true',
  });
  assert.equal(response.statusCode, 200);
  assert.equal(requestUrl.pathname, '/v1/query/web-analytics/visits/aggregate');
  assert.equal(requestUrl.searchParams.get('projectId'), 'prj_test');
  assert.equal(requestUrl.searchParams.get('teamId'), 'team_test');
  assert.equal(requestUrl.searchParams.get('by'), 'requestPath');
  assert.equal(requestUrl.searchParams.get('limit'), '100');
  assert.equal(
    requestOptions.headers.Authorization,
    'Bearer test-token-never-return-this'
  );
});
