const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const savingsSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    userId: {
      type: Number,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true,
    },
    date: {
      type: Date,
      required: [true, 'Date is required'],
      default: Date.now,
    },
    category: {
      type: Number,
      ref: 'Category',
      required: [true, 'Category is required'],
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0, 'Amount cannot be negative'],
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    paymentMode: {
      type: String,
      enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Card', 'Other'],
      default: 'Cash',
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
    toJSON: {
      transform: (doc, ret) => {
        if (ret.date) ret.date = formatDate(ret.date);
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        delete ret.__v;
        delete ret.id;
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        if (ret.date) ret.date = formatDate(ret.date);
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        delete ret.__v;
        delete ret.id;
        return ret;
      },
    },
  }
);

// Indexes for fast lookup & filtering
savingsSchema.index({ userId: 1, date: -1 });
savingsSchema.index({ userId: 1, category: 1 });
savingsSchema.index({ date: -1 });
savingsSchema.index({ category: 1 });
savingsSchema.index({ createdAt: -1 });

savingsSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('savingsId');
  }
});

const Savings = mongoose.model('Savings', savingsSchema);

module.exports = Savings;
