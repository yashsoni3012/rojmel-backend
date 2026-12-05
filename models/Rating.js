const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const RATING_STATUSES = ['pending', 'approved', 'rejected'];

const ratingSchema = new mongoose.Schema(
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
    rating: {
      type: Number,
      required: [true, 'Rating is required'],
      min: [1, 'Rating must be between 1 and 5'],
      max: [5, 'Rating must be between 1 and 5'],
      validate: {
        validator: (val) => Number.isInteger(val) && val >= 1 && val <= 5,
        message: 'Rating must be an integer between 1 and 5',
      },
    },
    review: {
      type: String,
      trim: true,
      maxlength: [2000, 'Review cannot exceed 2000 characters'],
      default: '',
    },
    status: {
      type: String,
      enum: {
        values: RATING_STATUSES,
        message: 'Status must be pending, approved, or rejected',
      },
      default: 'pending',
      index: true,
    },
    adminNote: {
      type: String,
      trim: true,
      maxlength: [1000, 'Admin note cannot exceed 1000 characters'],
      default: '',
    },
    reviewedBy: {
      type: Number,
      ref: 'User',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
    toJSON: {
      transform: (doc, ret) => {
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        if (ret.reviewedAt) ret.reviewedAt = formatDate(ret.reviewedAt);
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        if (ret.reviewedAt) ret.reviewedAt = formatDate(ret.reviewedAt);
        return ret;
      },
    },
  }
);

ratingSchema.pre('validate', function () {
  if (this.user !== undefined && this.user !== null && (this.userId === undefined || this.userId === null)) {
    this.userId = this.user;
  }
  if (this.userId !== undefined && this.userId !== null && (this.user === undefined || this.user === null)) {
    this.user = this.userId;
  }
});

ratingSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('ratingId');
  }
});

const Rating = mongoose.model('Rating', ratingSchema);
Rating.RATING_STATUSES = RATING_STATUSES;

module.exports = Rating;
