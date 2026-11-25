const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const incomeSchema = new mongoose.Schema(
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
    title: {
      type: String,
      trim: true,
      default: '',
    },
    amount: {
      type: Number,
      required: [true, 'Amount is required'],
      min: [0, 'Amount cannot be negative'],
    },
    category: {
      type: Number,
      ref: 'Category',
      required: [true, 'Category is required'],
    },
    date: {
      type: Date,
      required: [true, 'Date is required'],
      default: Date.now,
    },
    paymentMode: {
      type: String,
      enum: ['Cash', 'Bank Transfer', 'UPI', 'Cheque', 'Other'],
      default: 'Cash',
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
    toJSON: {
      transform: (doc, ret) => {
        if (ret.date) ret.date = formatDate(ret.date);
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        if (ret.date) ret.date = formatDate(ret.date);
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
  }
);

// Indexes
incomeSchema.index({ userId: 1, date: -1 });
incomeSchema.index({ userId: 1, category: 1 });
incomeSchema.index({ date: -1 });
incomeSchema.index({ category: 1 });

incomeSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('incomeId');
  }
});

const Income = mongoose.model('Income', incomeSchema);

module.exports = Income;
