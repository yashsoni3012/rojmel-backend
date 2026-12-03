const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { getUserById, adminLogin } = require('../controllers/adminController');

const createResponse = () => ({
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
});

test('getUserById omits subscription features', async () => {
  const originalFindById = User.findById;
  const originalFindOne = Subscription.findOne;
  let planProjection;
  const user = {
    _id: 6,
    ownerName: 'Test Vendor',
    email: 'vendor@example.com',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
  };
  const subscription = {
    _id: 12,
    user: 6,
    plan: {
      _id: 1,
      code: 'free',
      name: 'Free Plan',
      duration: '30 Days',
      durationDays: 30,
      billingCycle: 'free',
      features: ['daily reports', 'cloud sync'],
    },
    features: ['daily reports', 'cloud sync'],
    price: 0,
    amount: 0,
    status: 'active',
    paymentStatus: 'completed',
    startDate: new Date('2026-11-01T00:00:00.000Z'),
    endDate: new Date('2026-12-01T00:00:00.000Z'),
  };

  User.findById = () => ({
    select() {
      return {
        lean: async () => user,
      };
    },
  });
  Subscription.findOne = () => ({
    sort() {
      return this;
    },
    populate(path, projection) {
      assert.equal(path, 'plan');
      planProjection = projection;
      return {
        lean: async () => subscription,
      };
    },
  });

  try {
    const response = createResponse();
    await getUserById({ params: { id: '6' } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(
      Object.prototype.hasOwnProperty.call(response.body.data.subscription, 'features'),
      false
    );
    assert.equal(planProjection.includes('features'), false);
    assert.equal(response.body.data.subscription.planName, 'Free Plan');
  } finally {
    User.findById = originalFindById;
    Subscription.findOne = originalFindOne;
  }
});

test('adminLogin returns token and sets SameSite=None Secure cookie behind HTTPS proxy', async () => {
  const originalFindOne = User.findOne;
  const cookieCalls = [];

  User.findOne = () => ({
    select: async () => ({
      _id: 1,
      ownerName: 'Super Admin',
      email: 'rojmelsupport@gmail.com',
      role: 'super_admin',
      matchPassword: async () => true,
    }),
  });

  try {
    const res = {
      statusCode: null,
      body: null,
      clearCookie() {},
      cookie(name, value, options) {
        cookieCalls.push({ name, value, options });
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };

    await adminLogin(
      {
        headers: { 'x-forwarded-proto': 'https' },
        body: { email: 'rojmelsupport@gmail.com', password: 'secret' },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.ok(typeof res.body.token === 'string' && res.body.token.length > 10);
    assert.equal(cookieCalls[0].name, 'adminToken');
    assert.equal(cookieCalls[0].options.secure, true);
    assert.equal(cookieCalls[0].options.sameSite, 'none');
  } finally {
    User.findOne = originalFindOne;
  }
});
