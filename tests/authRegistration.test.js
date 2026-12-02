const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const { registerUser } = require('../controllers/authController');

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

test('registration activates the account and assigns a 30-day Free Plan regardless of requested plan', async () => {
  const originals = {
    userFindOne: User.findOne,
    userCreate: User.create,
    seedDefaultPlans: SubscriptionPlan.seedDefaultPlans,
    planFindOne: SubscriptionPlan.findOne,
    subscriptionUpdateMany: Subscription.updateMany,
    subscriptionCreate: Subscription.create,
  };
  const createdAt = new Date('2026-12-02T10:00:00.000Z');
  const freePlan = {
    _id: 1,
    name: 'Free Plan',
    code: 'free',
    price: 99,
    duration: '400 Days',
    durationDays: 400,
    isActive: true,
    isArchived: false,
  };
  let createdUserInput;
  let createdSubscriptionInput;

  User.findOne = async () => null;
  User.create = async (input) => {
    createdUserInput = input;
    return {
      _id: 23,
      ...input,
      username: input.name,
      createdAt,
      updatedAt: createdAt,
    };
  };
  SubscriptionPlan.seedDefaultPlans = async () => {};
  SubscriptionPlan.findOne = async () => freePlan;
  Subscription.updateMany = async () => ({ modifiedCount: 0 });
  Subscription.create = async (input) => {
    createdSubscriptionInput = input;
    return { _id: 26, ...input };
  };

  try {
    const response = createResponse();
    await registerUser({
      body: {
        ownerName: 'New Vendor',
        email: `new-vendor-${Date.now()}@example.com`,
        mobile: '9876543210',
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
        planId: 2,
        paymentStatus: 'pending',
        autoActivate: false,
      },
    }, response);

    assert.equal(response.statusCode, 201);
    assert.equal(createdUserInput.isActive, true);
    assert.equal(createdUserInput.planId, 1);
    assert.equal(createdSubscriptionInput.status, 'active');
    assert.equal(createdSubscriptionInput.paymentStatus, 'completed');
    assert.equal(createdSubscriptionInput.approveStatus, 'approve');
    assert.equal(createdSubscriptionInput.durationDays, 30);
    assert.equal(createdSubscriptionInput.duration, '30 Days');
    assert.equal(createdSubscriptionInput.startDate.getTime(), createdAt.getTime());
    assert.equal(
      createdSubscriptionInput.endDate.getTime() - createdSubscriptionInput.startDate.getTime(),
      30 * 24 * 60 * 60 * 1000
    );
    assert.equal(response.body.data.subscription.remainingDays, 30);
  } finally {
    User.findOne = originals.userFindOne;
    User.create = originals.userCreate;
    SubscriptionPlan.seedDefaultPlans = originals.seedDefaultPlans;
    SubscriptionPlan.findOne = originals.planFindOne;
    Subscription.updateMany = originals.subscriptionUpdateMany;
    Subscription.create = originals.subscriptionCreate;
  }
});

test('expiry tracking marks subscriptions expiring within 7 and 3 days', () => {
  const getSubscriptionExpiryFlags = require('../utils/subscriptionExpiry');

  assert.deepEqual(getSubscriptionExpiryFlags('active', 7), {
    isExpiringIn7Days: true,
    isExpiringIn3Days: false,
  });
  assert.deepEqual(getSubscriptionExpiryFlags('active', 3), {
    isExpiringIn7Days: true,
    isExpiringIn3Days: true,
  });
  assert.deepEqual(getSubscriptionExpiryFlags('expired', 0), {
    isExpiringIn7Days: false,
    isExpiringIn3Days: false,
  });
});
