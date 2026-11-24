const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');
const { formatDate } = require('../utils/dateHelper');

const BUSINESS_TYPES = [
  'Grocery / Kirana Store',
  'Retail Shop',
  'Wholesale Business',
  'Medical Store',
  'Restaurant / Food Business',
  'Service Business',
  'Other',
];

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
    shopName: {
      type: String,
      trim: true,
      default: '',
    },
    businessType: {
      type: String,
      enum: {
        values: BUSINESS_TYPES,
        message: '{VALUE} is not a valid business type',
      },
      default: 'Other',
      trim: true,
    },
    city: {
      type: String,
      required: [true, 'City is required'],
      trim: true,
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

// Normalize businessType and interestedToJoinRojmel before validation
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

  if (this.businessType) {
    const trimmed = String(this.businessType).trim().toLowerCase();
    const matched = BUSINESS_TYPES.find(
      (b) => b.toLowerCase() === trimmed
    );
    if (matched) {
      this.businessType = matched;
    } else if (trimmed.includes('grocery') || trimmed.includes('kirana')) {
      this.businessType = 'Grocery / Kirana Store';
    } else if (trimmed.includes('retail')) {
      this.businessType = 'Retail Shop';
    } else if (trimmed.includes('wholesale')) {
      this.businessType = 'Wholesale Business';
    } else if (trimmed.includes('medical') || trimmed.includes('pharmacy')) {
      this.businessType = 'Medical Store';
    } else if (trimmed.includes('restaurant') || trimmed.includes('food')) {
      this.businessType = 'Restaurant / Food Business';
    } else if (trimmed.includes('service')) {
      this.businessType = 'Service Business';
    } else {
      this.businessType = 'Other';
    }
  } else {
    this.businessType = 'Other';
  }
});

// Auto-increment numeric ID
contactUsSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('contactUsId');
  }
});

const ContactUs = mongoose.model('ContactUs', contactUsSchema);

ContactUs.ContactUs = ContactUs;
ContactUs.BUSINESS_TYPES = BUSINESS_TYPES;

module.exports = ContactUs;
