const test = require('node:test');
const assert = require('node:assert/strict');
const Rating = require('../models/Rating');
const User = require('../models/User');
const { protect, requireSuperAdmin } = require('../middleware/authMiddleware');
const ratingRoutes = require('../routes/ratingRoutes');
const adminRatingRoutes = require('../routes/adminRatingRoutes');
const publicRatingRoutes = require('../routes/publicRatingRoutes');
const {
  submitRating,
  getMyRating,
  updateMyRating,
  getAdminRatingsOverview,
  getAdminRatings,
  getAdminRatingById,
  updateAdminRatingStatus,
  deleteAdminRating,
  getPublicRatingsOverview,
  getPublicRatings,
} = require('../controllers/ratingController');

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

const stubFindOne = (doc) => ({
  sort() {
    return this;
  },
  populate() {
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(doc).then(resolve, reject);
  },
});

const stubFindList = (docs) => ({
  populate() {
    return this;
  },
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return Promise.resolve(docs);
  },
});

test('submitRating validates 1-5 integer rating and creates pending rating', async () => {
  const originalCreate = Rating.create;
  let capturedPayload = null;

  Rating.create = async (payload) => {
    capturedPayload = payload;
    return {
      _id: 1,
      ...payload,
      createdAt: '2026-12-05T10:30:00.000Z',
      updatedAt: '2026-12-05T10:30:00.000Z',
    };
  };

  try {
    const invalidRes = createResponse();
    await submitRating({ user: { _id: 7 }, body: { rating: 6, review: 'Too high' } }, invalidRes);
    assert.equal(invalidRes.statusCode, 400);

    const decimalRes = createResponse();
    await submitRating({ user: { _id: 7 }, body: { rating: 4.5 } }, decimalRes);
    assert.equal(decimalRes.statusCode, 400);

    const okRes = createResponse();
    await submitRating(
      {
        user: { _id: 7 },
        body: {
          rating: 5,
          review: 'Rojmel is very useful for managing my daily business transactions.',
        },
      },
      okRes
    );

    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.success, true);
    assert.equal(okRes.body.message, 'Rating submitted successfully');
    assert.equal(capturedPayload.user, 7);
    assert.equal(capturedPayload.userId, 7);
    assert.equal(capturedPayload.status, 'pending');
    assert.deepEqual(okRes.body.data, {
      _id: 1,
      rating: 5,
      review: 'Rojmel is very useful for managing my daily business transactions.',
      status: 'pending',
      createdAt: '2026-12-05T10:30:00.000Z',
      updatedAt: '2026-12-05T10:30:00.000Z',
    });
  } finally {
    Rating.create = originalCreate;
  }
});

test('getMyRating and updateMyRating fetch and update vendor rating and reset status to pending', async () => {
  const originalFindOne = Rating.findOne;

  try {
    Rating.findOne = () => stubFindOne(null);
    const emptyRes = createResponse();
    await getMyRating({ user: { _id: 7 } }, emptyRes);
    assert.equal(emptyRes.statusCode, 200);
    assert.equal(emptyRes.body.hasRated, false);
    assert.equal(emptyRes.body.data, null);

    const missingPatchRes = createResponse();
    await updateMyRating({ user: { _id: 7 }, body: { rating: 4 } }, missingPatchRes);
    assert.equal(missingPatchRes.statusCode, 404);

    let saved = false;
    const existingDoc = {
      _id: 11,
      user: 7,
      rating: 4,
      review: 'Good app',
      status: 'approved',
      adminNote: 'Approved earlier',
      reviewedBy: 1,
      reviewedAt: new Date(),
      createdAt: '05-12-2026 10:30 AM',
      updatedAt: '05-12-2026 11:00 AM',
      async save() {
        saved = true;
        return this;
      },
    };
    Rating.findOne = () => stubFindOne(existingDoc);

    const myRes = createResponse();
    await getMyRating({ user: { _id: 7 } }, myRes);
    assert.equal(myRes.statusCode, 200);
    assert.equal(myRes.body.hasRated, true);
    assert.equal(myRes.body.data._id, 11);

    const patchRes = createResponse();
    await updateMyRating(
      { user: { _id: 7 }, body: { rating: 5, review: 'Even better now!' } },
      patchRes
    );
    assert.equal(patchRes.statusCode, 200);
    assert.equal(saved, true);
    assert.equal(existingDoc.rating, 5);
    assert.equal(existingDoc.review, 'Even better now!');
    assert.equal(existingDoc.status, 'pending');
    assert.equal(existingDoc.adminNote, '');
    assert.equal(existingDoc.reviewedBy, null);
    assert.equal(existingDoc.reviewedAt, null);
  } finally {
    Rating.findOne = originalFindOne;
  }
});

test('getAdminRatingsOverview returns aggregate stats and distribution', async () => {
  const originalAggregate = Rating.aggregate;

  try {
    Rating.aggregate = async () => [
      {
        totalRatings: 250,
        ratingSum: 1150,
        vendors: Array.from({ length: 180 }, (_, idx) => idx + 1),
        pendingReviews: 12,
        approvedReviews: 220,
        rejectedReviews: 18,
        star5: 140,
        star4: 70,
        star3: 25,
        star2: 10,
        star1: 5,
      },
    ];

    const res = createResponse();
    await getAdminRatingsOverview({}, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      success: true,
      data: {
        averageRating: 4.6,
        totalRatings: 250,
        vendorsRated: 180,
        pendingReviews: 12,
        approvedReviews: 220,
        rejectedReviews: 18,
        distribution: {
          5: 140,
          4: 70,
          3: 25,
          2: 10,
          1: 5,
        },
      },
    });

    Rating.aggregate = async () => [];
    const emptyRes = createResponse();
    await getAdminRatingsOverview({}, emptyRes);
    assert.equal(emptyRes.statusCode, 200);
    assert.equal(emptyRes.body.data.averageRating, 0);
    assert.equal(emptyRes.body.data.totalRatings, 0);
    assert.deepEqual(emptyRes.body.data.distribution, { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 });
  } finally {
    Rating.aggregate = originalAggregate;
  }
});

test('Super Admin rating list, details, status moderation, and delete work cleanly', async () => {
  const originals = {
    userFind: User.find,
    ratingFind: Rating.find,
    ratingCountDocuments: Rating.countDocuments,
    ratingFindById: Rating.findById,
    ratingFindByIdAndDelete: Rating.findByIdAndDelete,
  };

  let capturedFilter = null;
  const sampleRating = {
    _id: 5,
    rating: 5,
    review: 'Great daily ledger',
    status: 'pending',
    adminNote: '',
    reviewedBy: null,
    reviewedAt: null,
    user: {
      _id: 12,
      ownerName: 'Yash Patel',
      shopName: 'Patel Traders',
      email: 'yash@example.com',
      mobile: '9876543210',
      city: 'Rajkot',
    },
    createdAt: '05-12-2026 10:30 AM',
    updatedAt: '05-12-2026 10:30 AM',
    async populate() {
      return this;
    },
    async save() {
      return this;
    },
  };

  User.find = () => ({
    select() {
      return this;
    },
    lean: async () => [{ _id: 12 }],
  });
  Rating.find = (filter) => {
    capturedFilter = filter;
    return stubFindList([sampleRating]);
  };
  Rating.countDocuments = async () => 1;
  Rating.findById = (id) => stubFindOne(Number(id) === 5 ? sampleRating : null);
  Rating.findByIdAndDelete = async (id) => (Number(id) === 5 ? sampleRating : null);

  try {
    const listRes = createResponse();
    await getAdminRatings({ query: { status: 'pending', rating: '5', search: 'Patel' } }, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(capturedFilter.status, 'pending');
    assert.equal(capturedFilter.rating, 5);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].user.shopName, 'Patel Traders');

    const detailRes = createResponse();
    await getAdminRatingById({ params: { id: '5' } }, detailRes);
    assert.equal(detailRes.statusCode, 200);
    assert.equal(detailRes.body.data._id, 5);

    const badStatusRes = createResponse();
    await updateAdminRatingStatus(
      { params: { id: '5' }, body: { status: 'invalid' }, user: { _id: 1 } },
      badStatusRes
    );
    assert.equal(badStatusRes.statusCode, 400);

    const approveRes = createResponse();
    await updateAdminRatingStatus(
      {
        params: { id: '5' },
        body: { status: 'approved', adminNote: 'Verified vendor' },
        user: { _id: 1 },
      },
      approveRes
    );
    assert.equal(approveRes.statusCode, 200);
    assert.equal(sampleRating.status, 'approved');
    assert.equal(sampleRating.adminNote, 'Verified vendor');
    assert.equal(sampleRating.reviewedBy, 1);
    assert.ok(sampleRating.reviewedAt instanceof Date);

    const delRes = createResponse();
    await deleteAdminRating({ params: { id: '5' } }, delRes);
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.body.data, { _id: 5 });

    const notFoundDelRes = createResponse();
    await deleteAdminRating({ params: { id: '999' } }, notFoundDelRes);
    assert.equal(notFoundDelRes.statusCode, 404);
  } finally {
    User.find = originals.userFind;
    Rating.find = originals.ratingFind;
    Rating.countDocuments = originals.ratingCountDocuments;
    Rating.findById = originals.ratingFindById;
    Rating.findByIdAndDelete = originals.ratingFindByIdAndDelete;
  }
});

test('Public rating endpoints return only approved ratings and hide private vendor contact details', async () => {
  const originals = {
    aggregate: Rating.aggregate,
    find: Rating.find,
    countDocuments: Rating.countDocuments,
  };

  let capturedAggregateMatch = null;
  let capturedFindFilter = null;

  Rating.aggregate = async (pipeline) => {
    capturedAggregateMatch = pipeline.find((s) => s.$match)?.$match;
    return [
      {
        totalRatings: 220,
        ratingSum: 1034,
        vendors: Array.from({ length: 170 }, (_, idx) => idx + 1),
        star5: 140,
        star4: 60,
        star3: 15,
        star2: 3,
        star1: 2,
      },
    ];
  };
  Rating.find = (filter) => {
    capturedFindFilter = filter;
    return stubFindList([
      {
        _id: 9,
        rating: 5,
        review: 'Awesome ledger',
        status: 'approved',
        user: {
          _id: 12,
          ownerName: 'Yash Patel',
          shopName: 'Patel Traders',
          businessType: 'Retail Shop',
          city: 'Rajkot',
          email: 'secret@example.com',
          mobile: '9876543210',
        },
        createdAt: '05-12-2026 10:30 AM',
      },
    ]);
  };
  Rating.countDocuments = async () => 1;

  try {
    const overviewRes = createResponse();
    await getPublicRatingsOverview({}, overviewRes);
    assert.equal(overviewRes.statusCode, 200);
    assert.deepEqual(capturedAggregateMatch, { status: 'approved' });
    assert.equal(overviewRes.body.data.averageRating, 4.7);
    assert.equal(overviewRes.body.data.totalRatings, 220);
    assert.equal(overviewRes.body.data.totalReviews, 220);

    const listRes = createResponse();
    await getPublicRatings({ query: {} }, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.deepEqual(capturedFindFilter, { status: 'approved' });
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].vendor.shopName, 'Patel Traders');
    assert.equal(
      Object.prototype.hasOwnProperty.call(listRes.body.data[0].vendor, 'email'),
      false
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(listRes.body.data[0].vendor, 'mobile'),
      false
    );
  } finally {
    Rating.aggregate = originals.aggregate;
    Rating.find = originals.find;
    Rating.countDocuments = originals.countDocuments;
  }
});

test('rating routers enforce protect, requireSuperAdmin, and public access appropriately', () => {
  assert.equal(
    ratingRoutes.stack.some((layer) => layer.handle === protect),
    true,
    'vendor rating routes must use protect'
  );
  assert.equal(
    adminRatingRoutes.stack.some((layer) => layer.handle === requireSuperAdmin),
    true,
    'admin rating routes must use requireSuperAdmin'
  );
  assert.equal(
    publicRatingRoutes.stack.some(
      (layer) => layer.handle === protect || layer.handle === requireSuperAdmin
    ),
    false,
    'public rating routes must not require auth'
  );
});
