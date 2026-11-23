const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: [true, 'Coupon code is required'],
      unique: true,
      uppercase: true,
      trim: true,
    },
    discountPercentage: {
      type: Number,
      required: [true, 'Discount percentage is required'],
      min: [1, 'Discount percentage must be at least 1%'],
      max: [100, 'Discount percentage cannot exceed 100%'],
    },
    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    targetPlan: {
      type: String,
      enum: ['all', 'monthly', 'quarterly', 'half_yearly', 'pro', 'premium'],
      default: 'all',
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

const defaultCoupons = [
  {
    code: 'ROJMEL10',
    discountPercentage: 10,
    discountAmount: 0,
    targetPlan: 'all',
    description: '10% discount on all plans',
  },
  {
    code: 'WELCOME50',
    discountPercentage: 50,
    discountAmount: 0,
    targetPlan: 'all',
    description: '50% welcome discount on first purchase',
  },
  {
    code: 'SAVE20',
    discountPercentage: 20,
    discountAmount: 0,
    targetPlan: 'all',
    description: '20% special discount on any paid plan',
  },
];

couponSchema.statics.seedDefaultCoupons = async function (force = false) {
  if (force) {
    await this.deleteMany({});
    await this.insertMany(defaultCoupons);
    return;
  }
  for (const c of defaultCoupons) {
    await this.updateOne(
      { code: c.code },
      { $set: c },
      { upsert: true }
    );
  }
};

const Coupon = mongoose.model('Coupon', couponSchema);

module.exports = {
  Coupon,
  defaultCoupons,
};
