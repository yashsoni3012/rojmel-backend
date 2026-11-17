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

// Pre-save hook: Automatically calculate discountAmount and final amount
subscriptionPlanSchema.pre('save', function (next) {
  if (this.originalAmount === undefined || this.originalAmount === null) {
    this.originalAmount = this.amount || 0;
  }
  const orig = Math.max(0, Number(this.originalAmount) || 0);

  if (this.discountAmount !== undefined && this.discountAmount !== null && this.discountAmount > 0) {
    this.amount = Math.max(0, orig - this.discountAmount);
    if (orig > 0) {
      this.discountPercentage = Math.round((this.discountAmount / orig) * 100);
    }
  } else if (this.discountPercentage !== undefined && this.discountPercentage !== null && this.discountPercentage > 0) {
    const pct = Math.min(100, Math.max(0, Number(this.discountPercentage)));
    this.discountAmount = Math.round((orig * pct) / 100);
    this.amount = Math.max(0, orig - this.discountAmount);
  } else if (this.amount !== undefined && this.amount !== null && orig > this.amount) {
    this.discountAmount = orig - this.amount;
    this.discountPercentage = Math.round((this.discountAmount / orig) * 100);
  } else {
    this.discountAmount = 0;
    this.discountPercentage = 0;
    this.amount = orig;
  }
  this.price = this.amount;
  next();
});

// The 3 streamlined plans: Free, Pro, Premium
// Pro: Original ₹129, with coupon ROJMEL20 gives ₹99
// Premium: Original ₹1299, with coupon SPECIAL30/SPECIAL20 gives ₹999
const defaultPlans = [
  {
    _id: 1,
    name: 'Free',
    code: 'free',
    originalAmount: 0,
    discountPercentage: 0,
    discountAmount: 0,
    amount: 0,
    price: 0,
    duration: '7 Days',
    durationDays: 7,
    billingCycle: 'free',
    badge: '7 Days Trial',
    isPopular: false,
    couponCode: '',
    description: 'Essential ledger tools for individual personal use with 7 days trial',
    features: [
      'Daily Income & Expense logging',
      'Basic Category tracking',
      'Local offline storage',
      'Standard calculations & statistics',
      'Single device access',
    ],
    isActive: true,
  },
  {
    _id: 2,
    name: 'Pro',
    code: 'pro',
    originalAmount: 129,
    discountPercentage: 0,
    discountAmount: 0,
    amount: 129,
    price: 129,
    duration: '1 Month',
    durationDays: 30,
    billingCycle: 'monthly',
    badge: 'Save ₹30',
    isPopular: true,
    couponCode: 'ROJMEL20',
    description: 'Advanced insights and analytics for professionals at ₹129/month (Get for ₹99 with coupon ROJMEL20)',
    features: [
      'Everything in Free',
      'Unlimited entries across all modules',
      'Petrol & Mileage log calculator',
      'Savings & Investment tracking',
      'Detailed visual category analytics',
      'Excel & PDF monthly reports',
    ],
    isActive: true,
  },
  {
    _id: 3,
    name: 'Premium',
    code: 'premium',
    originalAmount: 1299,
    discountPercentage: 0,
    discountAmount: 0,
    amount: 1299,
    price: 1299,
    duration: '1 Year',
    durationDays: 365,
    billingCycle: 'yearly',
    badge: 'Save ₹300',
    isPopular: false,
    couponCode: 'SPECIAL30',
    description: 'Comprehensive financial suite with direct assistance & cloud backups at ₹1299/year (Get for ₹999 with coupon SPECIAL30)',
    features: [
      'Everything in Pro',
      'Multi-account ledger management',
      'Automated monthly budgeting & alerts',
      'Vendor & client note tags',
      'Tax & GST summary calculation',
      'Permanent cloud data backup',
      'Direct developer assistance',
    ],
    isActive: true,
  },
];

subscriptionPlanSchema.statics.seedDefaultPlans = async function (force = false) {
  if (force) {
    await this.deleteMany({});
    await this.insertMany(defaultPlans);
    console.log('Seeded the 3 streamlined subscription plans: Free, Pro, Premium');
    return;
  }
  for (const p of defaultPlans) {
    await this.updateOne(
      { _id: p._id },
      { $set: p },
      { upsert: true }
    );
  }
};

const SubscriptionPlan = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);

module.exports = {
  SubscriptionPlan,
  defaultPlans,
};
