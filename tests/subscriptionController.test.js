const test = require('node:test');
const assert = require('node:assert/strict');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan, defaultPlans } = require('../models/SubscriptionPlan');
const { requireActiveSubscription } = require('../middleware/authMiddleware');
const { Counter } = require('../models/Counter');
const User = require('../models/User');
const {
  getAdminPlans,
  createPlan,
  updatePlan,
  deletePlan,
  purchaseSubscription,
  getAllSubscriptions,
  getMySubscription,
} = require('../controllers/subscriptionController');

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

test('getAllSubscriptions excludes the specified subscription and subscriptions without users', async () => {
  const originalAggregate = Subscription.aggregate;
  const originalUpdateMany = Subscription.updateMany;
  const user = new User({
    _id: 23,
    ownerName: 'Narendra Ranpura',
    name: 'Narendra Ranpura',
    username: 'Narendra Ranpura',
    profileImage: 'https://cdn.example.com/profile.png',
    planId: 1,
    currentPlan: 'Free Plan',
    paymentStatus: 'completed',
    approveStatus: 'pending',
  });
  const subscription = {
    _id: 26,
    plan: 1,
    planName: 'Free Plan',
    price: 0,
    amount: 0,
    paymentMethod: 'free',
    paymentStatus: 'completed',
    status: 'active',
    approveStatus: 'approve',
    startDate: new Date('2026-11-27T00:00:00.000Z'),
    endDate: new Date('2026-12-27T00:00:00.000Z'),
    user,
  };
  const orphanSubscription = { ...subscription, _id: 20, user: null };
  const excludedSubscription = { ...subscription, _id: 3 };
  Subscription.updateMany = async () => ({ modifiedCount: 0 });
  Subscription.aggregate = async (pipeline) => {
    assert.ok(pipeline.some((stage) => stage.$unwind === '$user'));
    const match = pipeline.find((stage) => stage.$match).$match;
    assert.deepEqual(match._id, { $ne: 3 });
    const returnedSubscriptions = [
      subscription,
      orphanSubscription,
      excludedSubscription,
    ].filter((item) => item.user && item._id !== match._id.$ne);
    return [{
      data: returnedSubscriptions,
      totalItems: [{ count: returnedSubscriptions.length }],
    }];
  };

  try {
    const response = createResponse();

    await getAllSubscriptions({ query: {} }, response);

    assert.equal(response.statusCode, 200);
    const serialized = JSON.parse(JSON.stringify(response.body));
    assert.deepEqual(serialized.data.map((item) => item._id), [26]);
    assert.equal(serialized.pagination.total_items, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(serialized.data[0], 'approveStatus'), false);
    assert.deepEqual(serialized.data[0].user, {
      _id: 23,
      ownerName: 'Narendra Ranpura',
      name: 'Narendra Ranpura',
      profileImage: 'https://cdn.example.com/profile.png',
    });
    assert.equal(Object.prototype.hasOwnProperty.call(serialized.data[0], 'amount'), false);
  } finally {
    Subscription.aggregate = originalAggregate;
    Subscription.updateMany = originalUpdateMany;
  }
});

test('getMySubscription omits plan features from the response', async () => {
  const originals = {
    userFindById: User.findById,
    subscriptionFindOne: Subscription.findOne,
  };
  const startDate = new Date('2026-11-27T00:00:00.000Z');
  const endDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
  const activeSubscription = {
    _id: 26,
    user: { _id: 23, ownerName: 'Narendra Ranpura' },
    plan: {
      _id: 1,
      name: 'Free Plan',
      isActive: true,
      isArchived: false,
      features: ['Daily reports', 'Cloud sync'],
    },
    planName: 'Free Plan',
    planCode: 'free',
    durationDays: 30,
    features: ['Daily reports', 'Cloud sync'],
    price: 0,
    paymentMethod: 'free',
    paymentStatus: 'completed',
    status: 'active',
    startDate,
    endDate,
    toJSON() {
      return {
        price: this.price,
        amount: this.price,
        paymentMethod: this.paymentMethod,
        paymentStatus: this.paymentStatus,
        startDate: this.startDate,
        endDate: this.endDate,
      };
    },
  };
  User.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: 23, ownerName: 'Narendra Ranpura' }),
  });
  Subscription.findOne = () => ({
    sort() {
      return this;
    },
    populate(path) {
      return path === 'plan' ? activeSubscription : this;
    },
  });

  try {
    const response = createResponse();
    await getMySubscription({ user: { _id: 23 } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(response.body.data, 'features'), false);
    assert.equal(response.body.data.planName, 'Free Plan');
  } finally {
    User.findById = originals.userFindById;
    Subscription.findOne = originals.subscriptionFindOne;
  }
});

test('getAdminPlans includes inactive plans', async () => {
  const originalSeedDefaultPlans = SubscriptionPlan.seedDefaultPlans;
  const originalFind = SubscriptionPlan.find;
  const inactivePlan = { _id: 5, name: 'Annual', isActive: false };
  SubscriptionPlan.seedDefaultPlans = async () => {};
  SubscriptionPlan.find = () => ({
    sort() {
      return this;
    },
    lean: async () => [inactivePlan],
  });

  try {
    const response = createResponse();
    await getAdminPlans({}, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.count, 1);
    assert.equal(response.body.data.length, 1);
    assert.equal(response.body.data[0]._id, 5);
    assert.equal(response.body.data[0].name, 'Annual');
    assert.equal(response.body.data[0].isActive, false);
    assert.equal(Object.prototype.hasOwnProperty.call(response.body.data[0], 'amount'), false);
  } finally {
    SubscriptionPlan.seedDefaultPlans = originalSeedDefaultPlans;
    SubscriptionPlan.find = originalFind;
  }
});

test('new plan IDs continue after the highest existing plan ID', async () => {
  const originalFindOne = SubscriptionPlan.findOne;
  const originalCounterUpdate = Counter.findByIdAndUpdate;
  let sequence = 0;
  SubscriptionPlan.findOne = () => ({
    sort() {
      return this;
    },
    select() {
      return this;
    },
    lean: async () => ({ _id: 4 }),
  });
  Counter.findByIdAndUpdate = async (_id, update) => {
    if (update.$max) sequence = Math.max(sequence, update.$max.seq);
    if (update.$inc) sequence += update.$inc.seq;
    return { seq: sequence };
  };

  try {
    assert.equal(await SubscriptionPlan.getNextPlanId(), 5);
    assert.equal(await SubscriptionPlan.getNextPlanId(), 6);
  } finally {
    SubscriptionPlan.findOne = originalFindOne;
    Counter.findByIdAndUpdate = originalCounterUpdate;
  }
});

test('seedDefaultPlans does not recreate intentionally deleted defaults', async () => {
  const originalCountDocuments = SubscriptionPlan.countDocuments;
  const originalInsertMany = SubscriptionPlan.insertMany;
  let insertedDefaults = false;
  SubscriptionPlan.countDocuments = async () => 3;
  SubscriptionPlan.insertMany = async () => {
    insertedDefaults = true;
  };

  try {
    await SubscriptionPlan.seedDefaultPlans();
    assert.equal(insertedDefaults, false);
  } finally {
    SubscriptionPlan.countDocuments = originalCountDocuments;
    SubscriptionPlan.insertMany = originalInsertMany;
  }
});

test('createPlan allocates an ID and accepts multipart values', async () => {
  const originals = {
    seedDefaultPlans: SubscriptionPlan.seedDefaultPlans,
    getNextPlanId: SubscriptionPlan.getNextPlanId,
    save: SubscriptionPlan.prototype.save,
  };
  let savedPlan;
  SubscriptionPlan.seedDefaultPlans = async () => {};
  SubscriptionPlan.getNextPlanId = async () => 5;
  SubscriptionPlan.prototype.save = async function () {
    savedPlan = this;
    return this;
  };

  try {
    const response = createResponse();
    await createPlan({
      body: {
        name: 'Annual',
        code: 'annual',
        price: '499',
        duration: '1 Year',
        durationDays: '180',
        isActive: 'false',
        features: 'Cloud sync,Reports',
      },
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(savedPlan._id, 5);
    assert.equal(savedPlan.price, 499);
    assert.equal(response.body.data.price, 499);
    assert.equal(Object.prototype.hasOwnProperty.call(response.body.data, 'amount'), false);
    assert.equal(savedPlan.isActive, false);
    assert.deepEqual(savedPlan.features, ['Cloud sync', 'Reports']);
  } finally {
    SubscriptionPlan.seedDefaultPlans = originals.seedDefaultPlans;
    SubscriptionPlan.getNextPlanId = originals.getNextPlanId;
    SubscriptionPlan.prototype.save = originals.save;
  }
});

test('updatePlan persists editable fields and boolean form values', async () => {
  const originalFindById = SubscriptionPlan.findById;
  const plan = {
    _id: 2,
    name: 'Monthly',
    code: 'monthly',
    price: 69,
    amount: 69,
    duration: '1 Month',
    durationDays: 30,
    isActive: true,
    async save() {},
  };
  SubscriptionPlan.findById = async () => plan;

  try {
    const response = createResponse();
    await updatePlan({
      params: { id: '2' },
      body: { price: '99', isActive: 'false', code: 'monthly-plus' },
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(plan.price, 99);
    assert.equal(response.body.data.price, 99);
    assert.equal(Object.prototype.hasOwnProperty.call(response.body.data, 'amount'), false);
    assert.equal(plan.isActive, false);
    assert.equal(plan.code, 'monthly-plus');
  } finally {
    SubscriptionPlan.findById = originalFindById;
  }
});

test('deletePlan prevents deleting plans referenced by subscriptions', async () => {
  const originals = {
    findById: SubscriptionPlan.findById,
    exists: Subscription.exists,
  };
  let deleted = false;
  SubscriptionPlan.findById = async () => ({
    async deleteOne() {
      deleted = true;
    },
  });
  Subscription.exists = async () => ({ _id: 10 });

  try {
    const response = createResponse();
    await deletePlan({ params: { id: '2' } }, response);

    assert.equal(response.statusCode, 409);
    assert.equal(deleted, false);
  } finally {
    SubscriptionPlan.findById = originals.findById;
    Subscription.exists = originals.exists;
  }
});

test('deletePlan removes unused plans when another plan remains', async () => {
  const originals = {
    findById: SubscriptionPlan.findById,
    countDocuments: SubscriptionPlan.countDocuments,
    exists: Subscription.exists,
  };
  let deleted = false;
  SubscriptionPlan.findById = async () => ({
    async deleteOne() {
      deleted = true;
    },
  });
  SubscriptionPlan.countDocuments = async () => 2;
  Subscription.exists = async () => null;

  try {
    const response = createResponse();
    await deletePlan({ params: { id: '5' } }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(deleted, true);
    assert.deepEqual(response.body.data, { id: 5 });
  } finally {
    SubscriptionPlan.findById = originals.findById;
    SubscriptionPlan.countDocuments = originals.countDocuments;
    Subscription.exists = originals.exists;
  }
});

test('deletePlan preserves the last remaining plan', async () => {
  const originals = {
    findById: SubscriptionPlan.findById,
    countDocuments: SubscriptionPlan.countDocuments,
    exists: Subscription.exists,
  };
  let deleted = false;
  SubscriptionPlan.findById = async () => ({
    async deleteOne() {
      deleted = true;
    },
  });

  test('updatePlan cannot change the system Free Plan validity', async () => {
    const originalFindById = SubscriptionPlan.findById;
    const freePlan = {
      _id: 1,
      code: 'free',
      name: 'Free Plan',
      price: 0,
      duration: '30 Days',
      durationDays: 30,
      isActive: true,
    };
    SubscriptionPlan.findById = async () => freePlan;

    try {
      const response = createResponse();
      await updatePlan({ params: { id: '1' }, body: { durationDays: '90' } }, response);

      assert.equal(response.statusCode, 400);
      assert.equal(freePlan.durationDays, 30);
    } finally {
      SubscriptionPlan.findById = originalFindById;
    }
  });

  test('deletePlan cannot remove the system Free Plan', async () => {
    const originalFindById = SubscriptionPlan.findById;
    SubscriptionPlan.findById = async () => ({ _id: 1, code: 'free' });

    try {
      const response = createResponse();
      await deletePlan({ params: { id: '1' } }, response);

      assert.equal(response.statusCode, 409);
    } finally {
      SubscriptionPlan.findById = originalFindById;
    }
  });
  SubscriptionPlan.countDocuments = async () => 1;
  Subscription.exists = async () => null;

  try {
    const response = createResponse();
    await deletePlan({ params: { id: '5' } }, response);

    assert.equal(response.statusCode, 409);
    assert.equal(deleted, false);
  } finally {
    SubscriptionPlan.findById = originals.findById;
    SubscriptionPlan.countDocuments = originals.countDocuments;
    Subscription.exists = originals.exists;
  }
});

test('updatePlan archives old plan and creates new active plan when active subscriptions exist', async () => {
  const originals = {
    findById: SubscriptionPlan.findById,
    getNextPlanId: SubscriptionPlan.getNextPlanId,
    save: SubscriptionPlan.prototype.save,
    countDocuments: Subscription.countDocuments,
  };
  const oldFeatures = ['Daily Income & Expense', 'Cloud sync'];
  let oldPlanSaved = false;
  let newPlanDoc = null;

  const oldPlan = {
    _id: 5,
    name: 'Pro',
    code: 'pro',
    price: 69,
    duration: '1 Month',
    durationDays: 30,
    billingCycle: 'monthly',
    badge: 'Popular',
    description: 'Original monthly plan',
    features: [...oldFeatures],
    isPopular: false,
    isActive: true,
    isArchived: false,
    version: 1,
    async save() {
      oldPlanSaved = true;
      return this;
    },
  };

  SubscriptionPlan.findById = async () => oldPlan;
  Subscription.countDocuments = async () => 3;
  SubscriptionPlan.getNextPlanId = async () => 6;
  SubscriptionPlan.prototype.save = async function () {
    newPlanDoc = this;
    return this;
  };

  try {
    const response = createResponse();
    await updatePlan(
      {
        params: { id: '5' },
        body: {
          name: 'Starter Plus',
          code: 'starter-plus',
          price: 199,
          duration: '6 Months',
          durationDays: 180,
          billingCycle: 'half-yearly',
          features: ['Updated feature A', 'Updated feature B'],
          isActive: true,
        },
      },
      response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.versioned, true);
    assert.equal(oldPlanSaved, true);

    // Old plan preserves original terms for active vendors and becomes unavailable immediately
    assert.equal(oldPlan.name, 'Pro');
    assert.equal(oldPlan.price, 69);
    assert.equal(oldPlan.durationDays, 30);
    assert.deepEqual(oldPlan.features, oldFeatures);
    assert.equal(oldPlan.isActive, false);
    assert.equal(oldPlan.isArchived, true);
    assert.equal(oldPlan.replacedByPlanId, 6);

    // New active plan created with edited details
    assert.equal(newPlanDoc._id, 6);
    assert.equal(newPlanDoc.name, 'Starter Plus');
    assert.equal(newPlanDoc.price, 199);
    assert.equal(newPlanDoc.durationDays, 180);
    assert.deepEqual(newPlanDoc.features, ['Updated feature A', 'Updated feature B']);
    assert.equal(newPlanDoc.isActive, true);
    assert.equal(newPlanDoc.isArchived, false);
    assert.equal(newPlanDoc.previousPlanId, 5);
    assert.equal(newPlanDoc.version, 2);
  } finally {
    SubscriptionPlan.findById = originals.findById;
    SubscriptionPlan.getNextPlanId = originals.getNextPlanId;
    SubscriptionPlan.prototype.save = originals.save;
    Subscription.countDocuments = originals.countDocuments;
  }
});

test('updatePlan rejects editing an archived plan', async () => {
  const originalFindById = SubscriptionPlan.findById;
  SubscriptionPlan.findById = async () => ({
    _id: 1,
    name: 'Old Plan',
    isActive: false,
    isArchived: true,
  });

  try {
    const response = createResponse();
    await updatePlan({ params: { id: '1' }, body: { isActive: true, price: 299 } }, response);
    assert.equal(response.statusCode, 409);
    assert.equal(response.body.success, false);
  } finally {
    SubscriptionPlan.findById = originalFindById;
  }
});

test('purchaseSubscription blocks inactive or archived old plans and stores snapshot on active plans', async () => {
  const originals = {
    seedDefaultPlans: SubscriptionPlan.seedDefaultPlans,
    seedDefaultCoupons: require('../models/Coupon').Coupon.seedDefaultCoupons,
    findById: SubscriptionPlan.findById,
    userFindById: User.findById,
    subCreate: Subscription.create,
  };
  const { Coupon } = require('../models/Coupon');

  SubscriptionPlan.seedDefaultPlans = async () => {};
  Coupon.seedDefaultCoupons = async () => {};
  User.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: 10, ownerName: 'Vendor Test', name: 'Vendor Test' }),
  });

  try {
    // 1) Archived / inactive old plan must be rejected even when requested by ID
    SubscriptionPlan.findById = async () => ({
      _id: 1,
      name: 'Old Free Plan',
      code: 'free',
      price: 0,
      duration: '3 Months',
      durationDays: 90,
      isActive: false,
      isArchived: true,
    });
    const blockedRes = createResponse();
    await purchaseSubscription(
      { user: { _id: 10 }, body: { planId: 1, paymentMethod: 'free' } },
      blockedRes
    );
    assert.equal(blockedRes.statusCode, 400);
    assert.equal(blockedRes.body.success, false);

    // 2) Active new plan stores full immutable plan snapshot on Subscription
    let createdSubPayload = null;
    SubscriptionPlan.findById = async () => ({
      _id: 2,
      name: 'Pro Plan',
      code: 'pro',
      price: 299,
      duration: '6 Months',
      durationDays: 180,
      billingCycle: 'half-yearly',
      badge: 'New',
      description: 'Pro access',
      features: ['Feature X', 'Feature Y'],
      isActive: true,
      isArchived: false,
    });
    Subscription.create = async (payload) => {
      createdSubPayload = payload;
      return { _id: 55, ...payload };
    };

    const okRes = createResponse();
    await purchaseSubscription(
      { user: { _id: 10 }, body: { planId: 2, paymentMethod: 'upi' } },
      okRes
    );
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.data.isActive, true);
    assert.equal(Object.prototype.hasOwnProperty.call(okRes.body.data, 'approveStatus'), false);
    assert.equal(createdSubPayload.plan, 2);
    assert.equal(createdSubPayload.planName, 'Pro Plan');
    assert.equal(createdSubPayload.duration, '6 Months');
    assert.equal(createdSubPayload.durationDays, 180);
    assert.deepEqual(createdSubPayload.features, ['Feature X', 'Feature Y']);
  } finally {
    SubscriptionPlan.seedDefaultPlans = originals.seedDefaultPlans;
    Coupon.seedDefaultCoupons = originals.seedDefaultCoupons;
    SubscriptionPlan.findById = originals.findById;
    User.findById = originals.userFindById;
    Subscription.create = originals.subCreate;
  }
});

test('default Free Plan has 30 days validity', () => {
  assert.equal(defaultPlans.length, 1);
  assert.equal(defaultPlans[0].code, 'free');
  assert.equal(defaultPlans[0].durationDays, 30);
  assert.equal(defaultPlans[0].duration, '30 Days');
});

test('requireActiveSubscription blocks due/expired vendor with 403 SUBSCRIPTION_REQUIRED and allows active vendor', async () => {
  const originals = {
    findOne: Subscription.findOne,
    updateMany: Subscription.updateMany,
  };

  Subscription.updateMany = async () => ({ modifiedCount: 0 });

  try {
    // 1) Expired / due vendor -> 403 SUBSCRIPTION_REQUIRED
    Subscription.findOne = () => ({
      select() {
        return this;
      },
      lean: async () => null,
    });

    const expiredRes = createResponse();
    let calledNext = false;
    await requireActiveSubscription({ user: { _id: 10, role: 'admin' } }, expiredRes, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(expiredRes.statusCode, 403);
    assert.equal(expiredRes.body.code, 'SUBSCRIPTION_REQUIRED');
    assert.match(expiredRes.body.message, /purchase a plan first/i);

    // 2) Active vendor -> calls next()
    Subscription.findOne = () => ({
      select() {
        return this;
      },
      lean: async () => ({ _id: 88, endDate: new Date(Date.now() + 86400000) }),
    });

    const activeRes = createResponse();
    let passed = false;
    await requireActiveSubscription({ user: { _id: 10, role: 'admin' } }, activeRes, () => {
      passed = true;
    });
    assert.equal(passed, true);
    assert.equal(activeRes.statusCode, null);
  } finally {
    Subscription.findOne = originals.findOne;
    Subscription.updateMany = originals.updateMany;
  }
});
