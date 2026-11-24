const mongoose = require('mongoose');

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
      unique: true,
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
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    price: {
      type: Number,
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
      enum: ['free', 'monthly', 'quarterly', 'half-yearly', 'yearly', 'one-time'],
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
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
  }
);

// Pre-save hook: Ensure price and amount are in sync
subscriptionPlanSchema.pre('save', async function () {
  if (this.price === undefined || this.price === null) {
    this.price = this.amount || 0;
  }
  if (this.amount === undefined || this.amount === null) {
    this.amount = this.price || 0;
  }
});

// The 4 clean subscription plans: 1 Free Trial + 3 Paid Plans
// Free Trial: 7 Days (₹0 - single-use)
// Monthly: ₹69 per month
// 3 Months: ₹149 per 3 months
// 6 Months: ₹449 per 6 months
const defaultPlans = [
  {
    _id: 1,
    name: 'Free Trial',
    code: 'free',
    price: 0,
    amount: 0,
    duration: '7 Days',
    durationDays: 7,
    billingCycle: 'free',
    badge: '7 Days Trial',
    isPopular: false,
    description: '7 days free trial (can be applied only once)',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Full access for 7 days (single-use trial)',
    ],
    isActive: true,
  },
  {
    _id: 2,
    name: 'Monthly',
    code: 'monthly',
    price: 69,
    amount: 69,
    duration: '1 Month',
    durationDays: 30,
    billingCycle: 'monthly',
    badge: 'Popular',
    isPopular: true,
    description: 'Full ledger & insights access for 1 month at ₹69',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Unlimited entries across all modules for 1 Month',
      'Automated monthly budgeting & alerts',
    ],
    isActive: true,
  },
  {
    _id: 3,
    name: '3 Months',
    code: 'quarterly',
    price: 199,
    amount: 199,
    duration: '3 Months',
    durationDays: 90,
    billingCycle: 'quarterly',
    badge: 'Popular',
    isPopular: false,
    description: 'Full ledger & insights access for 3 months at ₹199',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Unlimited entries across all modules for 3 Months',
      'Automated monthly budgeting & alerts',
      'Multi-account ledger management',
    ],
    isActive: true,
  },
  {
    _id: 4,
    name: '6 Months',
    code: 'half_yearly',
    price: 379,
    amount: 379,
    duration: '6 Months',
    durationDays: 180,
    billingCycle: 'half-yearly',
    badge: 'Best Value',
    isPopular: false,
    description: 'Full ledger & insights access for 6 months at ₹379',
    features: [
      'Date-wise filtered Excel download (Daily, Monthly & Yearly calculated reports)',
      'Daily, Monthly & Yearly financial report analytics & calculated summaries',
      'Daily Income, Expense, Petrol & Savings tracking with auto net balance',
      'Category-wise expense breakdown & statistical analytics',
      'Local offline storage & secure cloud sync',
      'Unlimited entries across all modules for 6 Months',
      'Automated monthly budgeting & alerts',
      'Multi-account ledger management',
      'Priority cloud sync & direct developer assistance',
    ],
    isActive: true,
  },
];

subscriptionPlanSchema.statics.seedDefaultPlans = async function (force = false) {
  const count = await this.countDocuments();
  if (count === 0 || force) {
    await this.deleteMany({});
    await this.insertMany(defaultPlans);
    console.log('Seeded the 4 simplified subscription plans: Free Trial, Monthly (69), 3 Months (199), 6 Months (379)');
    return;
  }
  // If count is not 4 (e.g. missing some plans), ensure all 4 default IDs exist without overwriting customized fields
  for (const p of defaultPlans) {
    const exists = await this.findById(p._id);
    if (!exists) {
      await this.create(p);
    }
  }
};

const SubscriptionPlan = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);

module.exports = {
  SubscriptionPlan,
  defaultPlans,
};
