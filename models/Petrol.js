const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const petrolSchema = new mongoose.Schema(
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
    litres: {
      type: Number,
      min: [0, 'Litres cannot be negative'],
      default: null,
    },
    ratePerLitre: {
      type: Number,
      min: [0, 'Rate per litre cannot be negative'],
      default: null,
    },
    odometer: {
      type: Number,
      min: [0, 'Odometer reading cannot be negative'],
      default: null,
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
    expenseId: {
      type: Number,
      ref: 'Expense',
      default: null,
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
        // Remove duplicate/internal fields
        delete ret.__v;
        delete ret.id;
        delete ret.category;
        delete ret.user;
        delete ret.note;
        delete ret.rate;
        delete ret.odometerReading;
        delete ret.expenseId;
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
        delete ret.category;
        delete ret.user;
        delete ret.note;
        delete ret.rate;
        delete ret.odometerReading;
        delete ret.expenseId;
        return ret;
      },
    },
  }
);

// Indexes for fast lookup & filtering
petrolSchema.index({ userId: 1, date: -1 });
petrolSchema.index({ date: -1 });
petrolSchema.index({ createdAt: -1 });

petrolSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('petrolId');
  }
});

const Petrol = mongoose.model('Petrol', petrolSchema);

module.exports = Petrol;
