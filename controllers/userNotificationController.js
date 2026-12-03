const Announcement = require('../models/Announcement');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');

const buildUserVisibilityFilter = (userId) => {
  const numericId = Number(userId);
  return {
    $or: [
      { target: 'all' },
      ...(Number.isSafeInteger(numericId) && numericId > 0 ? [{ userIds: numericId }] : []),
    ],
  };
};

const formatUserNotification = (announcement, userId) => {
  const readBy = Array.isArray(announcement.readBy) ? announcement.readBy : [];
  const isRead = readBy.some((id) => Number(id) === Number(userId));

  return {
    _id: announcement._id,
    title: announcement.title,
    message: announcement.message || announcement.description || '',
    target: announcement.target,
    isRead,
    createdAt: announcement.createdAt,
    updatedAt: announcement.updatedAt,
  };
};

// @desc    Get announcements / notifications for authenticated user (all + userId-targeted)
// @route   GET /api/notifications (and /api/announcements)
// @access  Private
const getMyNotifications = async (req, res) => {
  try {
    const userId = Number(req.user?._id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const baseFilter = buildUserVisibilityFilter(userId);
    const { status, search } = req.query || {};
    const conditions = [baseFilter];

    const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (normalizedStatus === 'unread') {
      conditions.push({ readBy: { $ne: userId } });
    } else if (normalizedStatus === 'read') {
      conditions.push({ readBy: userId });
    }

    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      conditions.push({
        $or: [{ title: regex }, { message: regex }, { description: regex }],
      });
    }

    const queryFilter = conditions.length === 1 ? conditions[0] : { $and: conditions };
    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 50);

    const [items, totalItems, unreadCount, totalCount] = await Promise.all([
      Announcement.find(queryFilter)
        .sort({ _id: -1 })
        .skip(skip)
        .limit(itemPerPage)
        .lean(),
      Announcement.countDocuments(queryFilter),
      Announcement.countDocuments({
        $and: [baseFilter, { readBy: { $ne: userId } }],
      }),
      Announcement.countDocuments(baseFilter),
    ]);

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);
    return res.status(200).json({
      success: true,
      unreadCount,
      totalCount,
      ...pagInfo,
      data: items.map((item) => formatUserNotification(item, userId)),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch notifications',
      error: error.message,
    });
  }
};

// @desc    Get unread notification count for authenticated user
// @route   GET /api/notifications/unread-count
// @access  Private
const getUnreadNotificationCount = async (req, res) => {
  try {
    const userId = Number(req.user?._id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const baseFilter = buildUserVisibilityFilter(userId);
    const [unreadCount, totalCount] = await Promise.all([
      Announcement.countDocuments({
        $and: [baseFilter, { readBy: { $ne: userId } }],
      }),
      Announcement.countDocuments(baseFilter),
    ]);

    return res.status(200).json({
      success: true,
      unreadCount,
      totalCount,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch notification count',
      error: error.message,
    });
  }
};

// @desc    Mark a single notification as read for authenticated user
// @route   PATCH /api/notifications/:id/read
// @access  Private
const markNotificationAsRead = async (req, res) => {
  try {
    const userId = Number(req.user?._id);
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        success: false,
        message: 'Invalid notification ID',
      });
    }

    const baseFilter = buildUserVisibilityFilter(userId);
    const updated = await Announcement.findOneAndUpdate(
      { $and: [{ _id: id }, baseFilter] },
      { $addToSet: { readBy: userId } },
      { returnDocument: 'after' }
    ).lean();

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'Notification not found',
      });
    }

    const [unreadCount, totalCount] = await Promise.all([
      Announcement.countDocuments({
        $and: [baseFilter, { readBy: { $ne: userId } }],
      }),
      Announcement.countDocuments(baseFilter),
    ]);

    return res.status(200).json({
      success: true,
      message: 'Notification marked as read',
      unreadCount,
      totalCount,
      data: formatUserNotification(updated, userId),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update notification status',
      error: error.message,
    });
  }
};

// @desc    Mark all notifications for authenticated user as read
// @route   PATCH /api/notifications/read-all
// @access  Private
const markAllNotificationsAsRead = async (req, res) => {
  try {
    const userId = Number(req.user?._id);
    if (!Number.isSafeInteger(userId) || userId < 1) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const baseFilter = buildUserVisibilityFilter(userId);
    const result = await Announcement.updateMany(
      { $and: [baseFilter, { readBy: { $ne: userId } }] },
      { $addToSet: { readBy: userId } }
    );
    const totalCount = await Announcement.countDocuments(baseFilter);

    return res.status(200).json({
      success: true,
      message: 'All notifications marked as read',
      unreadCount: 0,
      totalCount,
      modifiedCount: result?.modifiedCount ?? 0,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to mark notifications as read',
      error: error.message,
    });
  }
};

module.exports = {
  getMyNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  buildUserVisibilityFilter,
};
