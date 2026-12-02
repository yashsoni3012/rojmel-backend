const test = require('node:test');
const assert = require('node:assert/strict');
const Category = require('../models/Category');
const { resolveCategory } = require('../utils/dateAndCategoryHelper');
const {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} = require('../controllers/categoryController');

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

test('Super Admin can list, create default, update (including isActive), and delete categories', async () => {
  const originals = {
    find: Category.find,
    countDocuments: Category.countDocuments,
    findOne: Category.findOne,
    create: Category.create,
    findOneAndDelete: Category.findOneAndDelete,
  };

  let createdPayload = null;
  const sampleDefault = {
    _id: 12,
    name: 'Emergency Fund',
    type: 'savings',
    description: '',
    isActive: true,
    isDefault: true,
    userId: null,
    async save() {
      return this;
    },
  };

  Category.find = (filter) => {
    // Super Admin filter must not force userId: authUserId restriction
    assert.equal(Object.prototype.hasOwnProperty.call(filter, '$or'), false);
    return {
      select(projection) {
        assert.equal(projection, '-description -isDefault -userId');
        return this;
      },
      sort() {
        return this;
      },
      skip() {
        return this;
      },
      limit: async () => {
        const categoryWithoutDescription = { ...sampleDefault };
        delete categoryWithoutDescription.description;
        delete categoryWithoutDescription.isDefault;
        delete categoryWithoutDescription.userId;
        return [categoryWithoutDescription];
      },
    };
  };
  Category.countDocuments = async () => 1;
  Category.findOne = async () => null;
  Category.create = async (payload) => {
    createdPayload = payload;
    return { _id: 13, ...payload };
  };
  Category.findOneAndDelete = async (q) => ({ _id: q._id });

  try {
    // 1) GET /api/categories as Super Admin
    const listRes = createResponse();
    await getCategories(
      { query: { type: 'savings' }, user: { _id: 1, role: 'super_admin' }, isSuperAdmin: true },
      listRes
    );
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].name, 'Emergency Fund');
    assert.equal(
      Object.prototype.hasOwnProperty.call(listRes.body.data[0], 'description'),
      false
    );
    assert.equal(Object.prototype.hasOwnProperty.call(listRes.body.data[0], 'isDefault'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(listRes.body.data[0], 'userId'), false);
    assert.equal(listRes.body.data[0].isActive, true);

    // 2) POST /api/categories creates default category with userId: null
    const createRes = createResponse();
    await createCategory(
      {
        user: { _id: 1, role: 'super_admin' },
        isSuperAdmin: true,
        body: { name: 'Gold Reserve', type: 'savings', isActive: true },
      },
      createRes
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createdPayload.isDefault, true);
    assert.equal(createdPayload.userId, null);
    assert.equal(createdPayload.type, 'savings');
    assert.equal(Object.prototype.hasOwnProperty.call(createdPayload, 'description'), false);

    // 3) PATCH /api/categories/:id allows toggling isActive on default category
    Category.findOne = async (q) => (Number(q._id) === 12 ? sampleDefault : null);
    const patchRes = createResponse();
    await updateCategory(
      {
        user: { _id: 1, role: 'super_admin' },
        isSuperAdmin: true,
        params: { id: '12' },
        body: { isActive: false },
      },
      patchRes
    );
    assert.equal(patchRes.statusCode, 200);
    assert.equal(sampleDefault.isActive, false);

    // 4) DELETE /api/categories/:id deletes category as Super Admin
    const delRes = createResponse();
    await deleteCategory(
      { user: { _id: 1, role: 'super_admin' }, isSuperAdmin: true, params: { id: '12' } },
      delRes
    );
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.body.data, { id: 12 });
  } finally {
    Category.find = originals.find;
    Category.countDocuments = originals.countDocuments;
    Category.findOne = originals.findOne;
    Category.create = originals.create;
    Category.findOneAndDelete = originals.findOneAndDelete;
  }
});

test('Vendor only receives active categories and cannot use inactive categories on writes', async () => {
  const originals = {
    find: Category.find,
    countDocuments: Category.countDocuments,
    findOne: Category.findOne,
  };

  const capturedFilters = [];
  let capturedGetByIdQuery = null;

  Category.find = (filter) => {
    capturedFilters.push(filter);
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip() {
        return this;
      },
      limit: async () => [],
    };
  };
  Category.countDocuments = async () => 0;
  Category.findOne = (query) => {
    capturedGetByIdQuery = query;
    if (query && query._id === 12 && query.isActive === true) {
      return {
        select: async () => null,
      };
    }
    return Promise.resolve({ _id: 12, name: 'Emergency Fund', type: 'savings', isActive: false });
  };

  try {
    // 1) Vendor requesting categories without isActive still enforces isActive: true
    const vendorListRes = createResponse();
    await getCategories(
      { query: { type: 'savings' }, user: { _id: 7, role: 'user' }, isSuperAdmin: false },
      vendorListRes
    );
    assert.equal(vendorListRes.statusCode, 200);
    assert.equal(capturedFilters[0].isActive, true);

    // 2) Vendor passing isActive=false is STILL restricted to isActive: true
    const vendorFalseRes = createResponse();
    await getCategories(
      { query: { isActive: 'false' }, user: { _id: 7, role: 'user' }, isSuperAdmin: false },
      vendorFalseRes
    );
    assert.equal(vendorFalseRes.statusCode, 200);
    assert.equal(capturedFilters[1].isActive, true);

    // 3) Vendor getCategoryById enforces isActive: true
    const vendorByIdRes = createResponse();
    await getCategoryById(
      { params: { id: '12' }, user: { _id: 7, role: 'user' }, isSuperAdmin: false },
      vendorByIdRes
    );
    assert.equal(vendorByIdRes.statusCode, 404);
    assert.equal(capturedGetByIdQuery.isActive, true);

    // 4) resolveCategory with requireActive rejects inactive category
    await assert.rejects(
      () => resolveCategory('Emergency Fund', 'savings', 7, { requireActive: true }),
      (err) => err.statusCode === 400 && /inactive/i.test(err.message)
    );
  } finally {
    Category.find = originals.find;
    Category.countDocuments = originals.countDocuments;
    Category.findOne = originals.findOne;
  }
});
