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
      enum: ['pro', 'premium', 'all'],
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
    code: 'ROJMEL20',
    discountPercentage: 23,
    discountAmount: 30,
    targetPlan: 'pro',
    description: 'Special Pro plan coupon - Get Pro for ₹99/month (Save ₹30)',
  },
  {
    code: 'SPECIAL20',
    discountPercentage: 23,
    discountAmount: 300,
    targetPlan: 'premium',
    description: 'Special Premium plan coupon - Get Premium for ₹999/year (Save ₹300)',
  },
  {
    code: 'SPECIAL30',
    discountPercentage: 23,
    discountAmount: 300,
    targetPlan: 'premium',
    description: 'Special Annual discount - Get Premium for ₹999/year (Save ₹300)',
  },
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
