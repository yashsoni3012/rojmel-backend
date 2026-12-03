const mongoose = require('mongoose');
const { getNextSequence } = require('./Counter');

const recipientUserSchema = new mongoose.Schema(
  {
    id: {
      type: Number,
      required: true,
    },
    username: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const announcementSchema = new mongoose.Schema(
  {
    _id: {
      type: Number,
    },
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters'],
    },
    message: {
      type: String,
      required: [true, 'Message is required'],
      trim: true,
      maxlength: [5000, 'Message cannot exceed 5000 characters'],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [5000, 'Description cannot exceed 5000 characters'],
      default: '',
    },
    target: {
      type: String,
      enum: ['all', 'selected'],
      required: true,
    },
    userIds: {
      type: [Number],
      required: true,
      validate: {
        validator: function (userIds) {
          return this.target !== 'selected' || userIds.length > 0;
        },
        message: 'At least one user ID is required for selected announcements',
      },
    },
    users: {
      type: [recipientUserSchema],
      default: [],
    },
    readBy: {
      type: [Number],
      default: [],
    },
    createdBy: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: true,
    _id: false,
    versionKey: false,
  }
);

announcementSchema.pre('validate', function () {
  if (!this.message && this.description) {
    this.message = this.description;
  }
  if (!this.description && this.message) {
    this.description = this.message;
  }
});

announcementSchema.pre('save', async function () {
  if (this.isNew && !this._id) {
    this._id = await getNextSequence('announcementId');
  }
});

module.exports = mongoose.model('Announcement', announcementSchema);
