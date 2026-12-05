const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const { Coupon } = require('../models/Coupon');
const { loginUser, getProfile, getMe } = require('../controllers/authController');
const {
  getMySubscription,
  purchaseSubscription,
  EXPIRED_SUBSCRIPTION_POPUP_MESSAGE,
} = require('../controllers/subscriptionController');
const {
  protect,
  protectCategoryRoute,
  requireActiveSubscription,
} = require('../middleware/authMiddleware');
const incomeRoutes = require('../routes/incomeRoutes');
const expenseRoutes = require('../routes/expenseRoutes');
const petrolRoutes = require('../routes/petrolRoutes');
const savingsRoutes = require('../routes/savingsRoutes');
const categoryRoutes = require('../routes/categoryRoutes');
const subscriptionRoutes = require('../routes/subscriptionRoutes');

const createResponse = () => ({
  statusCode: null,
  body: null,
  clearCookie() {
    return this;
  },
  cookie() {
    return this;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const createInactiveVendor = () => ({
  _id: 42,
  ownerName: 'Inactive Vendor',
  name: 'Inactive Vendor',
  username: 'Inactive Vendor',
  email: 'inactive@example.com',
  mobile: '9876543210',
  role: 'admin',
  planId: 1,
  currentPlan: 'Free Plan',
  paymentStatus: 'completed',
  isActive: false,
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  async matchPassword() {
    return true;
  },
  async save() {
    return this;
  },
  toJSON() {
    return {
      _id: this._id,
      ownerName: this.ownerName,
      name: this.name,
      username: this.username,
      email: this.email,
      mobile: this.mobile,
      role: this.role,
      planId: this.planId,
      currentPlan: this.currentPlan,
      paymentStatus: this.paymentStatus,
      isActive: this.isActive,
    };
  },
});

const stubSubscriptionQuery = (result) => ({
  sort() {
    return this;
  },
  populate() {
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(result).then(resolve, reject);
  },
});

test('inactive vendor can log in and receives read-only and expired popup state', async () => {
  const originals = {
    userFindOne: User.findOne,
    subFindOne: Subscription.findOne,
  };
  const vendor = createInactiveVendor();
  const activeSubInDb = {
    _id: 101,
    plan: { _id: 1, name: 'Free Plan', code: 'free', duration: '30 Days', durationDays: 30 },
    planName: 'Free Plan',
    planCode: 'free',
    durationDays: 30,
    price: 0,
    amount: 0,
    paymentMethod: 'free',
    paymentStatus: 'completed',
    status: 'active',
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
  };

  User.findOne = () => ({
    select: async () => vendor,
  });
  Subscription.findOne = () => stubSubscriptionQuery(activeSubInDb);

  try {
    const res = createResponse();
    await loginUser(
      {
        headers: {},
        body: { email: vendor.email, password: 'SecretPassword@123' },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.token);
    assert.equal(res.body.data.isActive, false);
    assert.equal(res.body.data.isReadOnly, true);
    assert.equal(res.body.data.showPopup, true);
    assert.equal(res.body.data.popupType, 'expired');
    assert.equal(res.body.data.popupMessage, EXPIRED_SUBSCRIPTION_POPUP_MESSAGE);
    assert.equal(res.body.data.subscription.isActive, false);
    assert.equal(res.body.data.subscription.isExpired, true);
    assert.equal(res.body.data.subscription.showPopup, true);
  } finally {
    User.findOne = originals.userFindOne;
    Subscription.findOne = originals.subFindOne;
  }
});

test('protect and protectCategoryRoute allow inactive vendor read access while requireActiveSubscription blocks writes', async () => {
  const originals = {
    jwtVerify: jwt.verify,
    userFindById: User.findById,
    subFindOne: Subscription.findOne,
    subUpdateMany: Subscription.updateMany,
  };
  const vendor = createInactiveVendor();

  jwt.verify = () => ({ userId: vendor._id, role: 'admin' });
  User.findById = () => ({
    select: async () => vendor,
  });
  Subscription.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: 101, endDate: new Date(Date.now() + 86400000) }),
  });
  Subscription.updateMany = async () => ({ modifiedCount: 0 });

  try {
    const reqProtect = { headers: { authorization: 'Bearer valid-token' } };
    const resProtect = createResponse();
    let protectCalledNext = false;
    await protect(reqProtect, resProtect, () => {
      protectCalledNext = true;
    });
    assert.equal(protectCalledNext, true);
    assert.equal(resProtect.statusCode, null);
    assert.equal(reqProtect.user.isActive, false);

    const reqCat = { headers: { authorization: 'Bearer valid-token' } };
    const resCat = createResponse();
    let catCalledNext = false;
    await protectCategoryRoute(reqCat, resCat, () => {
      catCalledNext = true;
    });
    assert.equal(catCalledNext, true);
    assert.equal(resCat.statusCode, null);

    const writeRes = createResponse();
    let writeAllowed = false;
    await requireActiveSubscription(reqProtect, writeRes, () => {
      writeAllowed = true;
    });
    assert.equal(writeAllowed, false);
    assert.equal(writeRes.statusCode, 403);
    assert.equal(writeRes.body.code, 'SUBSCRIPTION_REQUIRED');
    assert.equal(writeRes.body.isAccountInactive, true);
    assert.equal(writeRes.body.isReadOnly, true);
    assert.match(writeRes.body.message, /subscription plan is expired/i);
  } finally {
    jwt.verify = originals.jwtVerify;
    User.findById = originals.userFindById;
    Subscription.findOne = originals.subFindOne;
    Subscription.updateMany = originals.subUpdateMany;
  }
});

test('getProfile, getMe, and getMySubscription return expired popup and read-only state for inactive vendor', async () => {
  const originals = {
    userFindById: User.findById,
    subUpdateMany: Subscription.updateMany,
    subFindOne: Subscription.findOne,
  };
  const vendor = createInactiveVendor();
  const activeSubInDb = {
    _id: 101,
    user: { _id: vendor._id, ownerName: vendor.ownerName },
    plan: {
      _id: 1,
      name: 'Free Plan',
      code: 'free',
      duration: '30 Days',
      durationDays: 30,
      isActive: true,
      isArchived: false,
    },
    planName: 'Free Plan',
    planCode: 'free',
    durationDays: 30,
    price: 0,
    amount: 0,
    paymentMethod: 'free',
    paymentStatus: 'completed',
    status: 'active',
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    endDate: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
    toJSON() {
      return {
        price: this.price,
        amount: this.amount,
        paymentMethod: this.paymentMethod,
        paymentStatus: this.paymentStatus,
        startDate: this.startDate,
        endDate: this.endDate,
      };
    },
  };

  User.findById = () => ({
    select() {
      return {
        lean: async () => vendor,
        ...vendor,
        then(resolve, reject) {
          return Promise.resolve(vendor).then(resolve, reject);
        },
      };
    },
  });
  Subscription.updateMany = async () => ({ modifiedCount: 0 });
  Subscription.findOne = () => stubSubscriptionQuery(activeSubInDb);

  try {
    const profileRes = createResponse();
    await getProfile({ user: { _id: vendor._id } }, profileRes);
    assert.equal(profileRes.statusCode, 200);
    assert.equal(profileRes.body.data.isActive, false);
    assert.equal(profileRes.body.data.isReadOnly, true);
    assert.equal(profileRes.body.data.showPopup, true);
    assert.equal(profileRes.body.data.popupMessage, EXPIRED_SUBSCRIPTION_POPUP_MESSAGE);
    assert.equal(profileRes.body.data.subscription.isActive, false);
    assert.equal(profileRes.body.data.subscription.isExpired, true);

    const meRes = createResponse();
    await getMe({ user: vendor }, meRes);
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.body.data.isActive, false);
    assert.equal(meRes.body.data.isReadOnly, true);
    assert.equal(meRes.body.data.showPopup, true);
    assert.equal(meRes.body.data.popupMessage, EXPIRED_SUBSCRIPTION_POPUP_MESSAGE);

    const mySubRes = createResponse();
    await getMySubscription({ user: { _id: vendor._id } }, mySubRes);
    assert.equal(mySubRes.statusCode, 200);
    assert.equal(mySubRes.body.data.status, 'expired');
    assert.equal(mySubRes.body.data.isActive, false);
    assert.equal(mySubRes.body.data.accountIsActive, false);
    assert.equal(mySubRes.body.data.isReadOnly, true);
    assert.equal(mySubRes.body.data.isExpired, true);
    assert.equal(mySubRes.body.data.showPopup, true);
    assert.equal(mySubRes.body.data.popupMessage, EXPIRED_SUBSCRIPTION_POPUP_MESSAGE);
  } finally {
    User.findById = originals.userFindById;
    Subscription.updateMany = originals.subUpdateMany;
    Subscription.findOne = originals.subFindOne;
  }
});

test('purchasing an active subscription plan reactivates an inactive vendor account', async () => {
  const originals = {
    seedDefaultPlans: SubscriptionPlan.seedDefaultPlans,
    seedDefaultCoupons: Coupon.seedDefaultCoupons,
    planFindById: SubscriptionPlan.findById,
    userFindById: User.findById,
    userFindByIdAndUpdate: User.findByIdAndUpdate,
    subUpdateMany: Subscription.updateMany,
    subCreate: Subscription.create,
  };

  let updatedUserPayload = null;
  SubscriptionPlan.seedDefaultPlans = async () => {};
  Coupon.seedDefaultCoupons = async () => {};
  SubscriptionPlan.findById = async () => ({
    _id: 2,
    name: 'Pro Plan',
    code: 'pro',
    price: 99,
    duration: '30 Days',
    durationDays: 30,
    billingCycle: 'monthly',
    features: ['All Features'],
    isActive: true,
    isArchived: false,
  });
  User.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: 42, ownerName: 'Inactive Vendor', isActive: false }),
  });
  User.findByIdAndUpdate = async (_id, update) => {
    updatedUserPayload = update;
    return { _id, ...update };
  };
  Subscription.updateMany = async () => ({ modifiedCount: 0 });
  Subscription.create = async (payload) => ({ _id: 99, ...payload });

  try {
    const res = createResponse();
    await purchaseSubscription(
      { user: { _id: 42 }, body: { planId: 2, paymentMethod: 'upi' } },
      res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.data.isActive, true);
    assert.equal(updatedUserPayload.isActive, true);
    assert.equal(updatedUserPayload.paymentStatus, 'completed');
    assert.equal(updatedUserPayload.planId, 2);
  } finally {
    SubscriptionPlan.seedDefaultPlans = originals.seedDefaultPlans;
    Coupon.seedDefaultCoupons = originals.seedDefaultCoupons;
    SubscriptionPlan.findById = originals.planFindById;
    User.findById = originals.userFindById;
    User.findByIdAndUpdate = originals.userFindByIdAndUpdate;
    Subscription.updateMany = originals.subUpdateMany;
    Subscription.create = originals.subCreate;
  }
});

test('all data module routes allow GET and protect POST/PUT/PATCH/DELETE with requireActiveSubscription while subscription purchase stays open', () => {
  const getRouteLayers = (router) =>
    router.stack.filter((layer) => layer.route).map((layer) => layer.route);

  for (const [name, router] of [
    ['incomes', incomeRoutes],
    ['expenses', expenseRoutes],
    ['petrol', petrolRoutes],
    ['savings', savingsRoutes],
    ['categories', categoryRoutes],
  ]) {
    const routes = getRouteLayers(router);
    for (const route of routes) {
      for (const layer of route.stack) {
        if (layer.method === 'get') {
          assert.notEqual(
            layer.handle,
            requireActiveSubscription,
            `${name} GET ${route.path} must remain accessible`
          );
        }
      }
      for (const method of ['post', 'put', 'patch', 'delete']) {
        if (route.methods[method]) {
          const hasGuard = route.stack.some(
            (layer) => layer.method === method && layer.handle === requireActiveSubscription
          );
          assert.equal(
            hasGuard,
            true,
            `${name} ${method.toUpperCase()} ${route.path} must enforce requireActiveSubscription`
          );
        }
      }
    }
  }

  const subRoutes = getRouteLayers(subscriptionRoutes);
  const purchaseRoute = subRoutes.find((r) => r.path === '/purchase' && r.methods.post);
  assert.ok(purchaseRoute, 'subscription /purchase route exists');
  assert.equal(
    purchaseRoute.stack.some((layer) => layer.handle === requireActiveSubscription),
    false,
    'subscription /purchase must remain accessible when vendor is inactive/expired'
  );
});
