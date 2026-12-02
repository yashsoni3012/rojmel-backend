const test = require('node:test');
const assert = require('node:assert/strict');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const { getAllSubscriptions } = require('../controllers/subscriptionController');

test('getAllSubscriptions excludes the specified subscription and subscriptions without users', async () => {
  const originalAggregate = Subscription.aggregate;
  const user = new User({
    _id: 23,
    ownerName: 'Narendra Ranpura',
    name: 'Narendra Ranpura',
    username: 'Narendra Ranpura',
    profileImage: 'https://cdn.example.com/profile.png',
    planId: 1,
    currentPlan: 'Free Trial',
    paymentStatus: 'completed',
    approveStatus: 'pending',
  });
  const subscription = {
    _id: 26,
    plan: 1,
    planName: 'Free Trial',
    price: 0,
    amount: 0,
    paymentMethod: 'free',
    paymentStatus: 'completed',
    status: 'active',
    approveStatus: 'approve',
    startDate: new Date('2026-11-27T00:00:00.000Z'),
    endDate: new Date('2027-11-27T00:00:00.000Z'),
    user,
  };
  const orphanSubscription = { ...subscription, _id: 20, user: null };
  const excludedSubscription = { ...subscription, _id: 3 };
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
    const response = {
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

    await getAllSubscriptions({ query: {} }, response);

    assert.equal(response.statusCode, 200);
    const serialized = JSON.parse(JSON.stringify(response.body));
    assert.deepEqual(serialized.data.map((item) => item._id), [26]);
    assert.equal(serialized.pagination.total_items, 1);
    assert.deepEqual(serialized.data[0].user, {
      _id: 23,
      ownerName: 'Narendra Ranpura',
      name: 'Narendra Ranpura',
      profileImage: 'https://cdn.example.com/profile.png',
    });
  } finally {
    Subscription.aggregate = originalAggregate;
  }
});
