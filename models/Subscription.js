const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');

const formatYMD = (date) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const subscriptionSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    user: {
      type: Number,
      ref: 'User',
      required: true,
      index: true,
    },
    userId: {
      type: Number,
      ref: 'User',
      required: true,
      index: true,
    },
    plan: {
      type: Number,
      ref: 'SubscriptionPlan',
      required: true,
    },
    planName: {
      type: String,
      required: true,
    },
    planCode: {
      type: String,
      default: '',
      trim: true,
    },
    duration: {
      type: String,
      default: '',
      trim: true,
    },
    durationDays: {
      type: Number,
      default: 0,
      min: 0,
    },
    billingCycle: {
      type: String,
      default: '',
      trim: true,
    },
    badge: {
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
    couponCode: {
      type: String,
      default: '',
      trim: true,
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
    paymentMethod: {
      type: String,
      enum: ['cash', 'upi', 'card', 'bank_transfer', 'online', 'free'],
      default: 'cash',
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'paid', 'completed', 'cancelled', 'not_required', 'failed'],
      default: 'pending',
    },
    status: {
      type: String,
      enum: ['active', 'pending', 'expired', 'cancelled'],
      default: 'pending',
      index: true,
    },
    approveStatus: {
      type: String,
      enum: ['pending', 'approve', 'cancel'],
      default: 'pending',
      index: true,
    },
    startDate: {
      type: Date,
      default: Date.now,
    },
    endDate: {
      type: Date,
      required: true,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
    toJSON: {
      transform: (doc, ret) => {
        const now = new Date();
        const end = new Date(ret.endDate);
        if (ret.status === 'active' && end < now) {
          ret.status = 'expired';
        }

        if (ret.status === 'active' && end >= now) {
          ret.remainingDays = Math.max(0, Math.ceil((end - now) / (1000 * 60 * 60 * 24)));
        } else {
          ret.remainingDays = 0;
        }

        ret.startDate = formatYMD(ret.startDate);
        ret.endDate = formatYMD(ret.endDate);
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        const now = new Date();
        const end = new Date(ret.endDate);
        if (ret.status === 'active' && end < now) {
          ret.status = 'expired';
        }

        if (ret.status === 'active' && end >= now) {
          ret.remainingDays = Math.max(0, Math.ceil((end - now) / (1000 * 60 * 60 * 24)));
        } else {
          ret.remainingDays = 0;
        }

        ret.startDate = formatYMD(ret.startDate);
        ret.endDate = formatYMD(ret.endDate);
        delete ret.__v;
        return ret;
      },
    },
  }
);

subscriptionSchema.pre('validate', function () {
  if (this.user && !this.userId) this.userId = this.user;
  if (this.userId && !this.user) this.user = this.userId;
});

subscriptionSchema.index({ user: 1, status: 1 });
subscriptionSchema.index({ userId: 1, status: 1 });
subscriptionSchema.index({ plan: 1, status: 1, endDate: -1 });
subscriptionSchema.index({ endDate: -1 });

subscriptionSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('subscriptionId');
  }
});

const Subscription = mongoose.model('Subscription', subscriptionSchema);

module.exports = Subscription;
