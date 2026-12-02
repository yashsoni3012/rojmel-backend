const mongoose = require('mongoose');
const { Counter } = require('./Counter');

const subscriptionPlanSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
    },
    originalAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    discountPercentage: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    price: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    duration: {
      type: String,
      required: true,
    },
    durationDays: {
      type: Number,
      required: true,
    },
    billingCycle: {
      type: String,
      enum: ['free', 'trial', 'monthly', 'quarterly', 'half-yearly', 'yearly', 'one-time'],
      default: 'yearly',
    },
    badge: {
      type: String,
      default: '',
    },
    isPopular: {
      type: Boolean,
      default: false,
    },
    couponCode: {
      type: String,
      default: '',
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    features: {
      type: [String],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    replacedByPlanId: {
      type: Number,
      default: null,
    },
    previousPlanId: {
      type: Number,
      default: null,
    },
    version: {
      type: Number,
      default: 1,
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
  }
);

subscriptionPlanSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { isArchived: false } }
);

// Pre-save hook: Ensure price is populated cleanly
subscriptionPlanSchema.pre('save', async function () {
  if (this.price === undefined || this.price === null) {
    this.price = Number(this.get('amount')) || 0;
  }
});

// Single active Free Plan: 3 Months Free Validity (90 Days - ₹0)
// Additional plans can be added anytime by Super Admin via POST /api/subscription/plans
const defaultPlans = [
  {
    _id: 1,
    name: 'Free Plan',
    code: 'free',
    price: 0,
    duration: '3 Months',
    durationDays: 90,
    billingCycle: 'free',
    badge: '3 Months Free',
    isPopular: false,
    description: '3 months free access (90 days full access)',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Full access for 3 months (90 days)',
    ],
    isActive: true,
  },
];

subscriptionPlanSchema.statics.getNextPlanId = async function () {
  const latestPlan = await this.findOne().sort({ _id: -1 }).select('_id').lean();
  const maxPlanId = Number(latestPlan?._id) || 0;

  await Counter.findByIdAndUpdate(
    'subscriptionPlanId',
    { $max: { seq: maxPlanId } },
    { upsert: true, setDefaultsOnInsert: false }
  );
  const counter = await Counter.findByIdAndUpdate(
    'subscriptionPlanId',
    { $inc: { seq: 1 } },
    { upsert: true, setDefaultsOnInsert: false, returnDocument: 'after' }
  );
  return counter.seq;
};

subscriptionPlanSchema.statics.seedDefaultPlans = async function (force = false) {
  const isDbConnected = mongoose.connection.readyState === 1;
  const count = await this.countDocuments();
  if (count === 0 || force) {
    await this.deleteMany({});
    await this.insertMany(defaultPlans);
    if (isDbConnected) {
      await Counter.findByIdAndUpdate(
        'migration_single_free_3months_v1',
        { $set: { seq: 1 } },
        { upsert: true }
      );
    }
    console.log('Seeded default Free Plan (3 Months / 90 Days)');
  } else if (isDbConnected) {
    // One-time migration: remove legacy seeded paid plans (2, 3, 4) and update Plan #1 to 3 Months Free
    const migrated = await Counter.findById('migration_single_free_3months_v1').lean();
    if (!migrated) {
      await this.deleteMany({
        _id: { $in: [2, 3, 4] },
        code: { $in: ['monthly', 'quarterly', 'half_yearly'] },
      });

      const freeSeed = defaultPlans[0];
      await this.findByIdAndUpdate(
        1,
        {
          $set: {
            name: freeSeed.name,
            code: freeSeed.code,
            price: 0,
            duration: freeSeed.duration,
            durationDays: freeSeed.durationDays,
            billingCycle: freeSeed.billingCycle,
            badge: freeSeed.badge,
            isPopular: false,
            description: freeSeed.description,
            features: freeSeed.features,
            isActive: true,
            isArchived: false,
          },
          $unset: { amount: '' },
        },
        { upsert: true }
      );

      await Counter.findByIdAndUpdate(
        'migration_single_free_3months_v1',
        { $set: { seq: 1 } },
        { upsert: true }
      );
      console.log('Migrated subscription plans to single 3-month Free Plan');
    }
  }

  // Ensure code index allows archived historical plans while keeping active plan codes unique
  if (isDbConnected) {
    const idxMigrated = await Counter.findById('migration_plan_versioning_indexes_v1').lean();
    if (!idxMigrated) {
      try {
        await this.updateMany(
          { isArchived: { $exists: false } },
          { $set: { isArchived: false, version: 1 } }
        );
        const indexes = await this.collection.indexes();
        const legacyCodeIdx = indexes.find(
          (idx) => idx.name === 'code_1' && !idx.partialFilterExpression
        );
        if (legacyCodeIdx) {
          await this.collection.dropIndex('code_1');
        }
        await this.syncIndexes();
        await Counter.findByIdAndUpdate(
          'migration_plan_versioning_indexes_v1',
          { $set: { seq: 1 } },
          { upsert: true }
        );
      } catch (err) {
        console.warn('SubscriptionPlan index migration warning:', err.message);
      }
    }
  }
};

const SubscriptionPlan = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);

module.exports = {
  SubscriptionPlan,
  defaultPlans,
};
