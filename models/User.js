const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const userSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    ownerName: {
      type: String,
      required: [true, 'Owner name is required'],
      trim: true,
    },
    name: {
      type: String,
      trim: true,
    },
    username: {
      type: String,
      trim: true,
    },
    profileImage: {
      type: String,
      default: null,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email address',
      ],
    },
    mobile: {
      type: String,
      required: [true, 'Mobile number is required'],
      trim: true,
      match: [/^[0-9]{10}$/, 'Mobile number must be exactly 10 digits'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },
    shopName: {
      type: String,
      trim: true,
      default: '',
    },
    businessType: {
      type: String,
      trim: true,
      default: '',
    },
    city: {
      type: String,
      trim: true,
      default: '',
    },
    address: {
      type: String,
      trim: true,
      default: '',
    },
    role: {
      type: String,
      default: 'admin',
    },
    planId: {
      type: Number,
      default: 1,
    },
    currentPlan: {
      type: String,
      default: 'Free Trial',
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'cancelled', 'completed'],
      default: 'completed',
    },
    approveStatus: {
      type: String,
      enum: ['pending', 'approve', 'rejected'],
      default: 'pending',
      index: true,
    },
    resetPasswordToken: String,
    resetPasswordExpire: Date,
  },
  {
    timestamps: true,
    _id: false,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.password;
        if (!ret.username) {
          ret.username = ret.name || ret.ownerName || '';
        }
        if (ret.planId === undefined) ret.planId = 1;
        if (!ret.currentPlan) ret.currentPlan = 'Free Trial';
        if (!ret.paymentStatus) ret.paymentStatus = 'completed';
        if (!ret.approveStatus) ret.approveStatus = 'pending';
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        delete ret.password;
        if (!ret.username) {
          ret.username = ret.name || ret.ownerName || '';
        }
        if (ret.planId === undefined) ret.planId = 1;
        if (!ret.currentPlan) ret.currentPlan = 'Free Trial';
        if (!ret.paymentStatus) ret.paymentStatus = 'completed';
        if (!ret.approveStatus) ret.approveStatus = 'pending';
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
  }
);

// Ensure name, ownerName and username stay in sync
userSchema.pre('validate', function () {
  const chosenName = this.username || this.name || this.ownerName;
  if (chosenName) {
    if (!this.username) this.username = chosenName;
    if (!this.name) this.name = chosenName;
    if (!this.ownerName) this.ownerName = chosenName;
  }
});

// Auto-increment numeric ID
userSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('userId');
  }

  // Hash password if modified
  if (this.isModified('password')) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }
});

// Method to verify password
userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Generate and hash password reset token
userSchema.methods.getResetPasswordToken = function () {
  // Generate random 32-byte token
  const resetToken = crypto.randomBytes(32).toString('hex');

  // Hash token and set to resetPasswordToken field
  this.resetPasswordToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  // Set expire time to 15 minutes from now
  this.resetPasswordExpire = Date.now() + 15 * 60 * 1000;

  return resetToken;
};

const User = mongoose.model('User', userSchema);

module.exports = User;

