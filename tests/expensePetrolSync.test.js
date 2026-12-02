const test = require('node:test');
const assert = require('node:assert/strict');
const Expense = require('../models/Expense');
const Petrol = require('../models/Petrol');
const Category = require('../models/Category');
const {
  createExpense,
  updateExpense,
  deleteExpense,
} = require('../controllers/expenseController');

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

test('createExpense with Petrol category syncs a linked Petrol entry', async () => {
  const originals = {
    categoryFindOne: Category.findOne,
    categoryFindById: Category.findById,
    expenseCreate: Expense.create,
    petrolCreate: Petrol.create,
  };

  let createdPetrolPayload = null;
  let savedExpensePetrolId = null;

  Category.findOne = async () => ({ _id: 6, name: 'Petrol', type: 'expense' });
  Category.findById = () => ({
    select() {
      return this;
    },
    lean: async () => ({ _id: 6, name: 'Petrol' }),
  });

  Expense.create = async (payload) => ({
    _id: 41,
    ...payload,
    petrolId: null,
    async save() {
      savedExpensePetrolId = this.petrolId;
      return this;
    },
    async populate() {
      return this;
    },
    toJSON() {
      return {
        _id: this._id,
        userId: this.userId,
        title: this.title,
        amount: this.amount,
        category: { _id: 6, name: 'Petrol' },
        date: '02-12-2026 12:00 AM',
        paymentMode: this.paymentMode,
        notes: this.notes,
        petrolId: this.petrolId,
      };
    },
  });

  Petrol.create = async (payload) => {
    createdPetrolPayload = payload;
    return { _id: 19, ...payload };
  };

  try {
    const res = createResponse();
    await createExpense(
      {
        user: { _id: 7 },
        body: {
          amount: 550,
          category: 'Petrol',
          date: '2026-12-02',
          paymentMode: 'UPI',
          notes: 'Bike refill',
          litres: 5.5,
          ratePerLitre: 100,
          odometer: 12450,
        },
      },
      res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(savedExpensePetrolId, 19);
    assert.equal(createdPetrolPayload.expenseId, 41);
    assert.equal(createdPetrolPayload.amount, 550);
    assert.equal(createdPetrolPayload.litres, 5.5);
    assert.equal(createdPetrolPayload.ratePerLitre, 100);
    assert.equal(createdPetrolPayload.odometer, 12450);
    assert.equal(res.body.data.petrolId, 19);
    assert.equal(res.body.data.litres, 5.5);
  } finally {
    Category.findOne = originals.categoryFindOne;
    Category.findById = originals.categoryFindById;
    Expense.create = originals.expenseCreate;
    Petrol.create = originals.petrolCreate;
  }
});

test('updateExpense changing category to/from Petrol syncs linked Petrol record', async () => {
  const originals = {
    expenseFindOne: Expense.findOne,
    categoryFindOne: Category.findOne,
    categoryFindById: Category.findById,
    petrolCreate: Petrol.create,
    petrolDelete: Petrol.findOneAndDelete,
  };

  let createdPetrol = false;
  let deletedPetrolId = null;

  const expenseDoc = {
    _id: 50,
    userId: 7,
    title: 'Fuel',
    amount: 300,
    category: 2,
    date: new Date('2026-12-02'),
    paymentMode: 'Cash',
    notes: 'Refill',
    petrolId: null,
    async save() {
      return this;
    },
    async populate() {
      return this;
    },
    toJSON() {
      return {
        _id: this._id,
        category: this.category,
        amount: this.amount,
        petrolId: this.petrolId,
      };
    },
  };

  Expense.findOne = async () => expenseDoc;

  Category.findOne = async (q) =>
    Number(q?._id) === 6 || q?.name?.test?.('Petrol') || String(q?.name).includes('Petrol')
      ? { _id: 6, name: 'Petrol' }
      : { _id: 2, name: 'Food' };

  // 1) Change category to Petrol -> creates Petrol record
  Category.findById = (id) => ({
    select() {
      return this;
    },
    lean: async () => (Number(id) === 6 ? { _id: 6, name: 'Petrol' } : { _id: 2, name: 'Food' }),
  });
  Petrol.create = async (payload) => {
    createdPetrol = true;
    return { _id: 77, ...payload };
  };
  Petrol.findOneAndDelete = async ({ _id }) => {
    deletedPetrolId = _id;
    return null;
  };
  // Need Petrol.find mock for attachFuelDetailsToExpenses
  const originalPetrolFind = Petrol.find;
  Petrol.find = () => ({
    select() {
      return this;
    },
    lean: async () => (expenseDoc.petrolId ? [{ _id: 77, litres: 3, ratePerLitre: 100, odometer: null }] : []),
  });

  try {
    const resToPetrol = createResponse();
    await updateExpense(
      {
        user: { _id: 7 },
        params: { id: '50' },
        body: { category: 6, litres: 3, ratePerLitre: 100 },
      },
      resToPetrol
    );
    assert.equal(resToPetrol.statusCode, 200);
    assert.equal(createdPetrol, true);
    assert.equal(expenseDoc.petrolId, 77);

    // 2) Change category away from Petrol -> deletes linked Petrol record
    const resToFood = createResponse();
    await updateExpense(
      {
        user: { _id: 7 },
        params: { id: '50' },
        body: { category: 2 },
      },
      resToFood
    );
    assert.equal(resToFood.statusCode, 200);
    assert.equal(deletedPetrolId, 77);
    assert.equal(expenseDoc.petrolId, null);
  } finally {
    Expense.findOne = originals.expenseFindOne;
    Category.findOne = originals.categoryFindOne;
    Category.findById = originals.categoryFindById;
    Petrol.create = originals.petrolCreate;
    Petrol.findOneAndDelete = originals.petrolDelete;
    Petrol.find = originalPetrolFind;
  }
});

test('deleteExpense removes linked Petrol record too', async () => {
  const originals = {
    expenseFindOneAndDelete: Expense.findOneAndDelete,
    petrolFindOneAndDelete: Petrol.findOneAndDelete,
    petrolDeleteMany: Petrol.deleteMany,
  };

  let deletedPetrolId = null;
  let deletedByExpenseId = null;

  Expense.findOneAndDelete = async () => ({ _id: 90, petrolId: 33 });
  Petrol.findOneAndDelete = async ({ _id }) => {
    deletedPetrolId = _id;
    return null;
  };
  Petrol.deleteMany = async ({ expenseId }) => {
    deletedByExpenseId = expenseId;
    return { deletedCount: 1 };
  };

  try {
    const res = createResponse();
    await deleteExpense({ user: { _id: 7 }, params: { id: '90' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(deletedPetrolId, 33);
    assert.equal(deletedByExpenseId, 90);
  } finally {
    Expense.findOneAndDelete = originals.expenseFindOneAndDelete;
    Petrol.findOneAndDelete = originals.petrolFindOneAndDelete;
    Petrol.deleteMany = originals.petrolDeleteMany;
  }
});
