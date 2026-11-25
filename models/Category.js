const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const categorySchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    name: {
      type: String,
      required: [true, 'Category name is required'],
      trim: true,
    },
    type: {
      type: String,
      enum: ['income', 'expense', 'savings', 'saving', 'invest', 'investment'],
      default: 'income',
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    userId: {
      type: Number,
      ref: 'User',
      index: true,
      default: null,
    },
    isDefault: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    _id: false,
    toJSON: {
      transform: (doc, ret) => {
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
  }
);

// Prevent duplicate category names for the same user and type
categorySchema.index({ name: 1, type: 1, userId: 1 }, { unique: true });

categorySchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('categoryId');
  }
});

const Category = mongoose.model('Category', categorySchema);

module.exports = Category;
