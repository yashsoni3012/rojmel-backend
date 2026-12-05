const Rating = require('../models/Rating');
const User = require('../models/User');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getAuthUserId } = require('../utils/authHelper');

const parseRatingValue = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 5) {
    return null;
  }
  return num;
};

const parseReviewInput = (body = {}) => {
  const hasReview =
    body.review !== undefined ||
    body.comment !== undefined ||
    body.feedback !== undefined ||
    body.message !== undefined;
  const raw = body.review ?? body.comment ?? body.feedback ?? body.message;
  const text = raw === undefined || raw === null ? '' : String(raw).trim();
  return { hasReview, text };
};

const normalizeAdminStatus = (rawStatus) => {
  if (rawStatus === undefined || rawStatus === null) return null;
  const normalized = String(rawStatus).trim().toLowerCase();
  if (['approved', 'approve'].includes(normalized)) return 'approved';
  if (['rejected', 'reject'].includes(normalized)) return 'rejected';
  if (normalized === 'pending') return 'pending';
  return null;
};

const parseNumericId = (rawId) => {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1) {
    return null;
  }
  return id;
};

const formatVendorRating = (doc) => {
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const formatted = {
    _id: obj._id,
    rating: obj.rating,
    review: obj.review || '',
    status: obj.status || 'pending',
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
  if (obj.adminNote) {
    formatted.adminNote = obj.adminNote;
  }
  return formatted;
};

const formatVendorSummary = (userDoc, fallbackId = null) => {
  if (!userDoc || typeof userDoc !== 'object') {
    return fallbackId !== null ? { _id: fallbackId } : null;
  }
  return {
    _id: userDoc._id,
    ownerName: userDoc.ownerName || userDoc.name || '',
    name: userDoc.name || userDoc.ownerName || '',
    username: userDoc.username || userDoc.name || userDoc.ownerName || '',
    shopName: userDoc.shopName || '',
    email: userDoc.email || '',
    mobile: userDoc.mobile || '',
    city: userDoc.city || '',
    profileImage: userDoc.profileImage || null,
  };
};

const formatAdminRating = (doc) => {
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const userSummary = formatVendorSummary(obj.user, obj.userId ?? null);
  const reviewedBySummary =
    obj.reviewedBy && typeof obj.reviewedBy === 'object'
      ? {
          _id: obj.reviewedBy._id,
          ownerName: obj.reviewedBy.ownerName || obj.reviewedBy.name || '',
          email: obj.reviewedBy.email || '',
        }
      : obj.reviewedBy || null;

  return {
    _id: obj._id,
    rating: obj.rating,
    review: obj.review || '',
    status: obj.status || 'pending',
    adminNote: obj.adminNote || '',
    reviewedBy: reviewedBySummary,
    reviewedAt: obj.reviewedAt || null,
    user: userSummary,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
};

const formatPublicRating = (doc) => {
  const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
  const u = obj.user && typeof obj.user === 'object' ? obj.user : null;
  const vendor = u
    ? {
        _id: u._id,
        ownerName: u.ownerName || u.name || '',
        shopName: u.shopName || '',
        businessType: u.businessType || '',
        city: u.city || '',
        profileImage: u.profileImage || null,
      }
    : null;

  return {
    _id: obj._id,
    rating: obj.rating,
    review: obj.review || '',
    status: obj.status || 'approved',
    vendor,
    createdAt: obj.createdAt,
  };
};

const buildRatingOverview = async (matchFilter = {}, { includeModerationCounts = false } = {}) => {
  const groupStage = {
    _id: null,
    totalRatings: { $sum: 1 },
    ratingSum: { $sum: '$rating' },
    vendors: { $addToSet: '$user' },
    star5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } },
    star4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
    star3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
    star2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
    star1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
  };

  if (includeModerationCounts) {
    groupStage.pendingReviews = {
      $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] },
    };
    groupStage.approvedReviews = {
      $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] },
    };
    groupStage.rejectedReviews = {
      $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] },
    };
  }

  const pipeline = [];
  if (Object.keys(matchFilter).length > 0) {
    pipeline.push({ $match: matchFilter });
  }
  pipeline.push({ $group: groupStage });

  const [stats] = await Rating.aggregate(pipeline);

  const totalRatings = Number(stats?.totalRatings || 0);
  const ratingSum = Number(stats?.ratingSum || 0);
  const averageRating = totalRatings > 0 ? Number((ratingSum / totalRatings).toFixed(1)) : 0;
  const vendorsRated = Array.isArray(stats?.vendors) ? stats.vendors.filter((v) => v !== null && v !== undefined).length : 0;

  const data = {
    averageRating,
    totalRatings,
    vendorsRated,
    distribution: {
      5: Number(stats?.star5 || 0),
      4: Number(stats?.star4 || 0),
      3: Number(stats?.star3 || 0),
      2: Number(stats?.star2 || 0),
      1: Number(stats?.star1 || 0),
    },
  };

  if (includeModerationCounts) {
    data.pendingReviews = Number(stats?.pendingReviews || 0);
    data.approvedReviews = Number(stats?.approvedReviews || 0);
    data.rejectedReviews = Number(stats?.rejectedReviews || 0);
  }

  return data;
};

// @desc    Submit a new rating & review (Vendor)
// @route   POST /api/ratings (and POST /api/ratings/my)
// @access  Private (Vendor)
const submitRating = async (req, res) => {
  try {
    const userId = getAuthUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const ratingValue = parseRatingValue(req.body?.rating);
    if (ratingValue === null) {
      return res.status(400).json({
        success: false,
        message: 'Rating must be an integer between 1 and 5',
      });
    }

    const { text: reviewText } = parseReviewInput(req.body);
    if (reviewText.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Review cannot exceed 2000 characters',
      });
    }

    const created = await Rating.create({
      user: userId,
      userId,
      rating: ratingValue,
      review: reviewText,
      status: 'pending',
    });

    return res.status(201).json({
      success: true,
      message: 'Rating submitted successfully',
      data: formatVendorRating(created),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to submit rating',
      error: error.message,
    });
  }
};

// @desc    Get logged-in vendor's rating
// @route   GET /api/ratings/my
// @access  Private (Vendor)
const getMyRating = async (req, res) => {
  try {
    const userId = getAuthUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const ratingDoc = await Rating.findOne({ user: userId }).sort({ _id: -1 });

    return res.status(200).json({
      success: true,
      hasRated: Boolean(ratingDoc),
      data: ratingDoc ? formatVendorRating(ratingDoc) : null,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch your rating',
      error: error.message,
    });
  }
};

// @desc    Update logged-in vendor's rating
// @route   PATCH /api/ratings/my (and PUT /api/ratings/my)
// @access  Private (Vendor)
const updateMyRating = async (req, res) => {
  try {
    const userId = getAuthUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const hasRatingInput = req.body?.rating !== undefined;
    const { hasReview, text: reviewText } = parseReviewInput(req.body);

    if (!hasRatingInput && !hasReview) {
      return res.status(400).json({
        success: false,
        message: 'Provide rating or review to update',
      });
    }

    let ratingValue;
    if (hasRatingInput) {
      ratingValue = parseRatingValue(req.body.rating);
      if (ratingValue === null) {
        return res.status(400).json({
          success: false,
          message: 'Rating must be an integer between 1 and 5',
        });
      }
    }

    if (hasReview && reviewText.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'Review cannot exceed 2000 characters',
      });
    }

    const filter = { user: userId };
    if (req.body?.ratingId !== undefined && req.body?.ratingId !== null) {
      const targetId = parseNumericId(req.body.ratingId);
      if (!targetId) {
        return res.status(400).json({
          success: false,
          message: 'Invalid rating ID',
        });
      }
      filter._id = targetId;
    }

    const ratingDoc = await Rating.findOne(filter).sort({ _id: -1 });
    if (!ratingDoc) {
      return res.status(404).json({
        success: false,
        message: 'No rating found. Please submit a rating first.',
      });
    }

    if (hasRatingInput) {
      ratingDoc.rating = ratingValue;
    }
    if (hasReview) {
      ratingDoc.review = reviewText;
    }
    ratingDoc.status = 'pending';
    ratingDoc.adminNote = '';
    ratingDoc.reviewedBy = null;
    ratingDoc.reviewedAt = null;

    await ratingDoc.save();

    return res.status(200).json({
      success: true,
      message: 'Rating updated successfully',
      data: formatVendorRating(ratingDoc),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update rating',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Overall rating statistics
// @route   GET /api/admin/ratings/overview
// @access  Private / Super Admin
const getAdminRatingsOverview = async (req, res) => {
  try {
    const data = await buildRatingOverview({}, { includeModerationCounts: true });
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch ratings overview',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Get all vendor ratings
// @route   GET /api/admin/ratings
// @access  Private / Super Admin
const getAdminRatings = async (req, res) => {
  try {
    const {
      status,
      rating,
      stars,
      userId,
      search,
      sortBy = '_id',
      order = 'desc',
    } = req.query || {};

    const filter = {};

    if (status && String(status).trim().toLowerCase() !== 'all') {
      const normalizedStatus = normalizeAdminStatus(status);
      if (!normalizedStatus) {
        return res.status(400).json({
          success: false,
          message: 'Invalid status filter. Allowed values: pending, approved, rejected',
        });
      }
      filter.status = normalizedStatus;
    }

    const rawRating = rating !== undefined ? rating : stars;
    if (rawRating !== undefined && rawRating !== '' && String(rawRating).toLowerCase() !== 'all') {
      const parsedStar = parseRatingValue(rawRating);
      if (parsedStar === null) {
        return res.status(400).json({
          success: false,
          message: 'Invalid rating filter. Must be an integer between 1 and 5',
        });
      }
      filter.rating = parsedStar;
    }

    if (userId !== undefined && userId !== '') {
      const parsedUserId = parseNumericId(userId);
      if (!parsedUserId) {
        return res.status(400).json({
          success: false,
          message: 'Invalid userId filter',
        });
      }
      filter.user = parsedUserId;
    }

    if (search && String(search).trim()) {
      const regex = new RegExp(String(search).trim(), 'i');
      const matchedUsers = await User.find({
        $or: [
          { ownerName: regex },
          { name: regex },
          { username: regex },
          { shopName: regex },
          { email: regex },
          { city: regex },
        ],
      })
        .select('_id')
        .lean();

      const matchedUserIds = matchedUsers.map((u) => u._id);
      filter.$or = [{ review: regex }];
      if (matchedUserIds.length > 0) {
        filter.$or.push({ user: { $in: matchedUserIds } });
      }
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);
    const sortOrder = String(order).toLowerCase() === 'asc' ? 1 : -1;
    const allowedSortFields = new Set(['_id', 'rating', 'status', 'createdAt', 'updatedAt']);
    const sortField = allowedSortFields.has(sortBy) ? sortBy : '_id';

    const [ratings, totalItems] = await Promise.all([
      Rating.find(filter)
        .populate('user', '_id ownerName name username shopName email mobile city profileImage')
        .populate('reviewedBy', '_id ownerName name email')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Rating.countDocuments(filter),
    ]);

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    return res.status(200).json({
      success: true,
      ...pagInfo,
      data: ratings.map(formatAdminRating),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch vendor ratings',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Get single rating details
// @route   GET /api/admin/ratings/:id
// @access  Private / Super Admin
const getAdminRatingById = async (req, res) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Invalid rating ID',
      });
    }

    const ratingDoc = await Rating.findById(id)
      .populate('user', '_id ownerName name username shopName email mobile city profileImage')
      .populate('reviewedBy', '_id ownerName name email');

    if (!ratingDoc) {
      return res.status(404).json({
        success: false,
        message: 'Rating not found',
      });
    }

    return res.status(200).json({
      success: true,
      data: formatAdminRating(ratingDoc),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch rating details',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Approve / Reject a vendor rating
// @route   PATCH /api/admin/ratings/:id/status
// @access  Private / Super Admin
const updateAdminRatingStatus = async (req, res) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Invalid rating ID',
      });
    }

    const nextStatus = normalizeAdminStatus(req.body?.status);
    if (!nextStatus) {
      return res.status(400).json({
        success: false,
        message: 'Valid status is required (pending, approved, or rejected)',
      });
    }

    const ratingDoc = await Rating.findById(id)
      .populate('user', '_id ownerName name username shopName email mobile city profileImage');

    if (!ratingDoc) {
      return res.status(404).json({
        success: false,
        message: 'Rating not found',
      });
    }

    const rawNote = req.body?.adminNote ?? req.body?.rejectionReason ?? req.body?.note;
    if (rawNote !== undefined) {
      const noteText = rawNote === null ? '' : String(rawNote).trim();
      if (noteText.length > 1000) {
        return res.status(400).json({
          success: false,
          message: 'Admin note cannot exceed 1000 characters',
        });
      }
      ratingDoc.adminNote = noteText;
    }

    ratingDoc.status = nextStatus;
    if (nextStatus === 'pending') {
      ratingDoc.reviewedBy = null;
      ratingDoc.reviewedAt = null;
    } else {
      ratingDoc.reviewedBy = req.user?._id || null;
      ratingDoc.reviewedAt = new Date();
    }

    await ratingDoc.save();
    if (typeof ratingDoc.populate === 'function') {
      await ratingDoc.populate('reviewedBy', '_id ownerName name email');
    }

    const message =
      nextStatus === 'approved'
        ? 'Rating approved successfully'
        : nextStatus === 'rejected'
        ? 'Rating rejected successfully'
        : 'Rating status updated successfully';

    return res.status(200).json({
      success: true,
      message,
      data: formatAdminRating(ratingDoc),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update rating status',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Delete a rating
// @route   DELETE /api/admin/ratings/:id
// @access  Private / Super Admin
const deleteAdminRating = async (req, res) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) {
      return res.status(400).json({
        success: false,
        message: 'Invalid rating ID',
      });
    }

    const deleted = await Rating.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Rating not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Rating deleted successfully',
      data: { _id: id },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete rating',
      error: error.message,
    });
  }
};

// @desc    Public: Overall approved rating summary
// @route   GET /api/public/ratings/overview
// @access  Public
const getPublicRatingsOverview = async (req, res) => {
  try {
    const overview = await buildRatingOverview(
      { status: 'approved' },
      { includeModerationCounts: false }
    );
    return res.status(200).json({
      success: true,
      data: {
        averageRating: overview.averageRating,
        totalRatings: overview.totalRatings,
        totalReviews: overview.totalRatings,
        vendorsRated: overview.vendorsRated,
        distribution: overview.distribution,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch public ratings overview',
      error: error.message,
    });
  }
};

// @desc    Public: Approved public reviews
// @route   GET /api/public/ratings
// @access  Public
const getPublicRatings = async (req, res) => {
  try {
    const { rating, stars, sortBy = '_id', order = 'desc' } = req.query || {};
    const filter = { status: 'approved' };

    const rawRating = rating !== undefined ? rating : stars;
    if (rawRating !== undefined && rawRating !== '' && String(rawRating).toLowerCase() !== 'all') {
      const parsedStar = parseRatingValue(rawRating);
      if (parsedStar === null) {
        return res.status(400).json({
          success: false,
          message: 'Invalid rating filter. Must be an integer between 1 and 5',
        });
      }
      filter.rating = parsedStar;
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);
    const sortOrder = String(order).toLowerCase() === 'asc' ? 1 : -1;
    const allowedSortFields = new Set(['_id', 'rating', 'createdAt']);
    const sortField = allowedSortFields.has(sortBy) ? sortBy : '_id';

    const [ratings, totalItems] = await Promise.all([
      Rating.find(filter)
        .populate('user', '_id ownerName name shopName businessType city profileImage')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Rating.countDocuments(filter),
    ]);

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    return res.status(200).json({
      success: true,
      ...pagInfo,
      data: ratings.map(formatPublicRating),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch public ratings',
      error: error.message,
    });
  }
};

module.exports = {
  submitRating,
  getMyRating,
  updateMyRating,
  getAdminRatingsOverview,
  getAdminRatings,
  getAdminRatingById,
  updateAdminRatingStatus,
  deleteAdminRating,
  getPublicRatingsOverview,
  getPublicRatings,
};
