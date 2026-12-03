const test = require('node:test');
const assert = require('node:assert/strict');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const Income = require('../models/Income');
const Expense = require('../models/Expense');
const Petrol = require('../models/Petrol');
const Savings = require('../models/Savings');
const {
  getSubscriptionRevenueReport,
  getTopPerformingVendorsReport,
} = require('../controllers/adminReportController');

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

test('getSubscriptionRevenueReport filters by month and returns vendor subscription revenue rows', async () => {
  const originalAggregate = Subscription.aggregate;

  Subscription.aggregate = async () => [
    {
      _id: 10,
      user: 101,
      planName: 'Monthly',
      billingCycle: 'monthly',
      amount: 999,
      paymentStatus: 'paid',
      status: 'active',
      effectiveDate: new Date('2026-12-02T10:00:00Z'),
      vendor: { _id: 101, ownerName: 'Yash Ranpura', shopName: 'Yash General Store', role: 'admin' },
    },
    {
      _id: 11,
      user: 102,
      planName: 'Yearly',
      billingCycle: 'yearly',
      amount: 4999,
      paymentStatus: 'paid',
      status: 'active',
      effectiveDate: new Date('2026-11-15T10:00:00Z'),
      vendor: { _id: 102, ownerName: 'Sanket Patel', shopName: 'Sanket Grocery', role: 'admin' },
    },
  ];

  try {
    const decRes = createResponse();
    await getSubscriptionRevenueReport({ query: { month: '2026-12' } }, decRes);
    assert.equal(decRes.statusCode, 200);
    assert.equal(decRes.body.data.length, 1);
    assert.equal(decRes.body.data[0].vendorName, 'Yash Ranpura');
    assert.equal(decRes.body.data[0].shopName, 'Yash General Store');
    assert.equal(decRes.body.data[0].plan, 'Monthly');
    assert.equal(decRes.body.data[0].revenue, 999);
    assert.equal(decRes.body.data[0].paymentStatus, 'Paid');
    assert.equal(decRes.body.summary.totalRevenue, 999);

    const allRes = createResponse();
    await getSubscriptionRevenueReport({ query: { month: 'all' } }, allRes);
    assert.equal(allRes.statusCode, 200);
    assert.equal(allRes.body.data.length, 2);
    assert.equal(allRes.body.summary.totalRevenue, 5998);
  } finally {
    Subscription.aggregate = originalAggregate;
  }
});

test('getTopPerformingVendorsReport ranks vendors by volume, counts entries without petrol double-counting, and computes growth', async () => {
  const originals = {
    userFind: User.find,
    incAgg: Income.aggregate,
    expAgg: Expense.aggregate,
    petAgg: Petrol.aggregate,
    savAgg: Savings.aggregate,
  };

  User.find = () => ({
    select() {
      return this;
    },
    lean: async () => [
      { _id: 1, ownerName: 'Yash Ranpura', shopName: 'Yash General Store', role: 'admin' },
      { _id: 2, ownerName: 'Sanket Patel', shopName: 'Sanket Grocery', role: 'admin' },
      { _id: 3, ownerName: 'Rahul Shah', shopName: 'Rahul Mart', role: 'admin' },
    ],
  });

  // Track whether Petrol aggregate filters out expense-synced rows
  let petrolMatchSeen = null;
  let incCall = 0;
  Income.aggregate = async () => {
    incCall += 1;
    // 1st call = current period, 2nd call = previous period
    if (incCall === 1) {
      return [
        { _id: 1, entries: 400, volume: 1000000 },
        { _id: 2, entries: 300, volume: 850000 },
        { _id: 3, entries: 280, volume: 700000 },
      ];
    }
    return [
      { _id: 1, volume: 800000 },
      { _id: 2, volume: 900000 },
      { _id: 3, volume: 800000 },
    ];
  };

  let expCall = 0;
  Expense.aggregate = async () => {
    expCall += 1;
    if (expCall === 1) {
      return [
        { _id: 1, entries: 50, volume: 250000 },
        { _id: 2, entries: 20, volume: 100000 },
      ];
    }
    return [{ _id: 1, volume: 200000 }];
  };

  Petrol.aggregate = async (pipeline) => {
    petrolMatchSeen = pipeline?.[0]?.$match || null;
    return [];
  };
  Savings.aggregate = async () => [];

  try {
    const res = createResponse();
    await getTopPerformingVendorsReport({ query: { period: '30d' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(petrolMatchSeen.expenseId, null);
    assert.equal(res.body.data.length, 3);

    assert.equal(res.body.data[0].rank, 1);
    assert.equal(res.body.data[0].shopName, 'Yash General Store');
    assert.equal(res.body.data[0].vendorName, 'Yash Ranpura');
    assert.equal(res.body.data[0].totalEntries, 450);
    assert.equal(res.body.data[0].totalVolume, 1250000);
    assert.equal(res.body.data[0].growth, '+25%');

    assert.equal(res.body.data[1].rank, 2);
    assert.equal(res.body.data[1].growth, '+5.56%');

    assert.equal(res.body.data[2].rank, 3);
    assert.equal(res.body.data[2].growth, '-12.5%');
  } finally {
    User.find = originals.userFind;
    Income.aggregate = originals.incAgg;
    Expense.aggregate = originals.expAgg;
    Petrol.aggregate = originals.petAgg;
    Savings.aggregate = originals.savAgg;
  }
});
