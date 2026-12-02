const mongoose = require('mongoose');
const { Counter } = require('./Counter');
const Subscription = require('./Subscription');

const FREE_PLAN_DURATION_DAYS = 30;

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

// Single active Free Plan: 30 Days Free Validity (₹0)
// Additional plans can be added anytime by Super Admin via POST /api/subscription/plans
const defaultPlans = [
  {
    _id: 1,
    name: 'Free Plan',
    code: 'free',
    price: 0,
    duration: `${FREE_PLAN_DURATION_DAYS} Days`,
    durationDays: FREE_PLAN_DURATION_DAYS,
    billingCycle: 'free',
    badge: `${FREE_PLAN_DURATION_DAYS} Days Free`,
    isPopular: false,
    description: '30 days free access',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Full access for 30 days',
    ],
    isActive: true,
    isArchived: false,
    version: 1,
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
        'migration_single_free_30days_v1',
        { $set: { seq: 1 } },
        { upsert: true }
      );
    }
    console.log('Seeded default Free Plan (30 Days)');
  } else if (isDbConnected) {
    // One-time migration: update legacy non-archived Plan #1 Free Plan to 30 Days validity
    const migrated = await Counter.findById('migration_single_free_30days_v1').lean();
    if (!migrated) {
      await this.deleteMany({
        _id: { $in: [2, 3, 4] },
        code: { $in: ['monthly', 'quarterly', 'half_yearly'] },
      });

      const freeSeed = defaultPlans[0];
      await this.updateOne(
        { _id: 1, code: 'free', isArchived: { $ne: true } },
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
        }
      );

      await Counter.findByIdAndUpdate(
        'migration_single_free_30days_v1',
        { $set: { seq: 1 } },
        { upsert: true }
      );
      console.log('Migrated Free Plan to 30 Days validity');
    }
  }

  // Ensure code index allows archived historical plans while keeping active plan codes unique
  if (isDbConnected) {
    let activeFreePlan = await this.findOne({
      code: 'free',
      isArchived: { $ne: true },
    })
      .select('_id price duration durationDays billingCycle isActive')
      .lean();
    if (!activeFreePlan) {
      activeFreePlan = await this.findOne({
        _id: 1,
        isArchived: { $ne: true },
      })
        .select('_id price duration durationDays billingCycle isActive')
        .lean();
    }
    if (!activeFreePlan) {
      const freePlanId = count === 0 ? 1 : await this.getNextPlanId();
      await this.create({ ...defaultPlans[0], _id: freePlanId });
    } else if (
      Number(activeFreePlan.price) !== 0 ||
      activeFreePlan.duration !== `${FREE_PLAN_DURATION_DAYS} Days` ||
      Number(activeFreePlan.durationDays) !== FREE_PLAN_DURATION_DAYS ||
      activeFreePlan.billingCycle !== 'free' ||
      activeFreePlan.isActive !== true
    ) {
      await this.updateOne(
        { _id: activeFreePlan._id },
        {
          $set: {
            name: defaultPlans[0].name,
            code: defaultPlans[0].code,
            price: 0,
            duration: `${FREE_PLAN_DURATION_DAYS} Days`,
            durationDays: FREE_PLAN_DURATION_DAYS,
            billingCycle: 'free',
            isArchived: false,
            isActive: true,
          },
        }
      );
    }

    const freeSubscriptionsMigrated = await Counter.findById(
      'migration_free_subscriptions_30days_v1'
    ).lean();
    if (!freeSubscriptionsMigrated) {
      const freeSubscriptions = await Subscription.find({
        $or: [{ plan: 1 }, { planCode: 'free' }],
        startDate: { $type: 'date' },
      })
        .select('_id startDate status')
        .lean();
      const now = new Date();
      const operations = freeSubscriptions.map((subscription) => {
        const startDate = new Date(subscription.startDate);
        const endDate = new Date(
          startDate.getTime() + FREE_PLAN_DURATION_DAYS * 24 * 60 * 60 * 1000
        );
        const update = {
          duration: `${FREE_PLAN_DURATION_DAYS} Days`,
          durationDays: FREE_PLAN_DURATION_DAYS,
          endDate,
        };
        if (subscription.status === 'active' && endDate < now) {
          update.status = 'expired';
          update.paymentStatus = 'pending';
        }
        return {
          updateOne: {
            filter: { _id: subscription._id },
            update: { $set: update },
          },
        };
      });
      if (operations.length) await Subscription.bulkWrite(operations);
      await Counter.findByIdAndUpdate(
        'migration_free_subscriptions_30days_v1',
        { $set: { seq: 1 } },
        { upsert: true }
      );
    }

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
  FREE_PLAN_DURATION_DAYS,
};
