const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const contactUsSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email address is required'],
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email address',
      ],
    },
    mobileNumber: {
      type: String,
      required: [true, 'Mobile number is required'],
      trim: true,
      match: [/^[0-9]{10}$/, 'Mobile number must be exactly 10 digits'],
    },
    message: {
      type: String,
      required: [true, 'Message is required'],
      trim: true,
    },
    interestedToJoinRojmel: {
      type: String,
      enum: ['Yes', 'No'],
      default: 'Yes',
    },
    status: {
      type: String,
      enum: ['pending', 'contacted', 'resolved', 'closed'],
      default: 'pending',
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.isInterestedToJoin;
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
    toObject: {
      transform: (doc, ret) => {
        delete ret.isInterestedToJoin;
        if (ret.createdAt) ret.createdAt = formatDate(ret.createdAt);
        if (ret.updatedAt) ret.updatedAt = formatDate(ret.updatedAt);
        return ret;
      },
    },
  }
);

// Format interestedToJoinRojmel to Yes / No
contactUsSchema.pre('validate', function () {
  if (this.interestedToJoinRojmel !== undefined && this.interestedToJoinRojmel !== null) {
    const val = String(this.interestedToJoinRojmel).trim().toLowerCase();
    if (val === 'no' || val === 'false') {
      this.interestedToJoinRojmel = 'No';
    } else {
      this.interestedToJoinRojmel = 'Yes';
    }
  } else {
    this.interestedToJoinRojmel = 'Yes';
  }
});

// Auto-increment numeric ID
contactUsSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('contactUsId');
  }
});

const ContactUs = mongoose.model('ContactUs', contactUsSchema);

module.exports = ContactUs;
