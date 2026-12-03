const Announcement = require('../models/Announcement');
const User = require('../models/User');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');

const parseUserIds = (rawList) => {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return null;
  }

  const parsedIds = [];
  for (const item of rawList) {
    const candidate =
      item && typeof item === 'object'
        ? (item.id ?? item._id ?? item.userId)
        : item;
    const rawId = typeof candidate === 'string' ? candidate.trim() : candidate;
    if (
      (typeof rawId !== 'number' && (typeof rawId !== 'string' || !/^\d+$/.test(rawId))) ||
      !Number.isSafeInteger(Number(rawId)) ||
      Number(rawId) < 1
    ) {
      return null;
    }
    parsedIds.push(Number(rawId));
  }

  return [...new Set(parsedIds)];
};

const toRecipientSummary = (user) => ({
  id: user._id,
  username: user.username || user.name || user.ownerName || user.email || '',
});

const formatAnnouncementResponse = (announcement, usersOverride = null) => {
  const users = Array.isArray(usersOverride)
    ? usersOverride
    : Array.isArray(announcement.users) && announcement.users.length > 0
    ? announcement.users.map((u) => ({ id: u.id, username: u.username || '' }))
    : (announcement.userIds || []).map((id) => ({ id, username: '' }));

  return {
    _id: announcement._id,
    title: announcement.title,
    message: announcement.message || announcement.description || '',
    target: announcement.target,
    recipientCount: users.length || (announcement.userIds ? announcement.userIds.length : 0),
    users,
    createdAt: announcement.createdAt,
  };
};

// @desc    Create a Super Admin announcement (all users or selected users)
// @route   POST /api/admin/announcement (and /admin/announcement)
// @access  Private / Super Admin
const createAdminAnnouncement = async (req, res) => {
  try {
    const body = req.body || {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const rawMessage = body.message ?? body.description;
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
    const rawSelection = body.userIds !== undefined ? body.userIds : body.users;
    const rawTarget =
      typeof body.target === 'string'
        ? body.target.trim().toLowerCase()
        : Array.isArray(rawSelection) && rawSelection.length > 0
        ? 'selected'
        : '';

    if (!title || !message) {
      return res.status(400).json({
        success: false,
        message: 'Title and message are required',
      });
    }

    if (title.length > 150 || message.length > 5000) {
      return res.status(400).json({
        success: false,
        message: 'Title cannot exceed 150 characters and message cannot exceed 5000 characters',
      });
    }

    if (!['all', 'selected'].includes(rawTarget)) {
      return res.status(400).json({
        success: false,
        message: 'Target must be either "all" or "selected"',
      });
    }

    let recipientUsers = [];
    if (rawTarget === 'all') {
      if (rawSelection !== undefined && (!Array.isArray(rawSelection) || rawSelection.length > 0)) {
        return res.status(400).json({
          success: false,
          message: 'Do not provide userIds or users when target is "all"',
        });
      }

      const users = await User.find({})
        .select('_id role username name ownerName email')
        .sort({ _id: 1 })
        .lean();
      recipientUsers = users.map(toRecipientSummary);
    } else {
      const userIds = parseUserIds(rawSelection);
      if (!userIds) {
        return res.status(400).json({
          success: false,
          message: 'For target "selected", provide a non-empty userIds/users array of valid user IDs',
        });
      }

      const users = await User.find({
        _id: { $in: userIds },
      })
        .select('_id role username name ownerName email')
        .sort({ _id: 1 })
        .lean();
      if (users.length !== userIds.length) {
        return res.status(400).json({
          success: false,
          message: 'One or more userIds are invalid or do not exist',
        });
      }
      recipientUsers = users.map(toRecipientSummary);
    }

    if (recipientUsers.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No vendor users are available to receive this announcement',
      });
    }

    const userIds = recipientUsers.map((u) => u.id);
    const announcement = await Announcement.create({
      title,
      message,
      description: message,
      target: rawTarget,
      userIds,
      users: recipientUsers,
      createdBy: req.user._id,
    });

    return res.status(201).json({
      success: true,
      message: 'Announcement created successfully',
      data: formatAnnouncementResponse(announcement, recipientUsers),
    });
  } catch (error) {
    return res.status(error.name === 'ValidationError' ? 400 : 500).json({
      success: false,
      message: 'Failed to create announcement',
      error: error.message,
    });
  }
};

// @desc    Get all announcements for Super Admin
// @route   GET /api/admin/announcement (and /admin/announcement)
// @access  Private / Super Admin
const getAdminAnnouncements = async (req, res) => {
  try {
    const { target } = req.query || {};
    const filter = {};
    if (target && ['all', 'selected'].includes(String(target).trim().toLowerCase())) {
      filter.target = String(target).trim().toLowerCase();
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);
    const [announcements, totalItems] = await Promise.all([
      Announcement.find(filter)
        .sort({ _id: -1 })
        .skip(skip)
        .limit(itemPerPage)
        .lean(),
      Announcement.countDocuments(filter),
    ]);

    // Backfill usernames for any legacy announcements without stored `users` snapshot
    const missingUserIds = new Set();
    for (const a of announcements) {
      if (!Array.isArray(a.users) || a.users.length === 0) {
        for (const id of a.userIds || []) missingUserIds.add(id);
      }
    }

    let userMap = new Map();
    if (missingUserIds.size > 0) {
      const lookupUsers = await User.find({ _id: { $in: Array.from(missingUserIds) } })
        .select('_id username name ownerName email')
        .lean();
      userMap = new Map(lookupUsers.map((u) => [u._id, toRecipientSummary(u)]));
    }

    const data = announcements.map((a) => {
      const resolvedUsers =
        Array.isArray(a.users) && a.users.length > 0
          ? a.users.map((u) => ({ id: u.id, username: u.username || '' }))
          : (a.userIds || []).map((id) => userMap.get(id) || { id, username: '' });
      return formatAnnouncementResponse(a, resolvedUsers);
    });

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);
    return res.status(200).json({
      success: true,
      ...pagInfo,
      data,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch announcements',
      error: error.message,
    });
  }
};

// @desc    Get single announcement by ID
// @route   GET /api/admin/announcement/:id
// @access  Private / Super Admin
const getAdminAnnouncementById = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        success: false,
        message: 'Invalid announcement ID',
      });
    }

    const announcement = await Announcement.findOne({ _id: id }).lean();
    if (!announcement) {
      return res.status(404).json({
        success: false,
        message: 'Announcement not found',
      });
    }

    let resolvedUsers = announcement.users;
    if (!Array.isArray(resolvedUsers) || resolvedUsers.length === 0) {
      const lookupUsers = await User.find({ _id: { $in: announcement.userIds || [] } })
        .select('_id username name ownerName email')
        .lean();
      const userMap = new Map(lookupUsers.map((u) => [u._id, toRecipientSummary(u)]));
      resolvedUsers = (announcement.userIds || []).map(
        (uid) => userMap.get(uid) || { id: uid, username: '' }
      );
    }

    return res.status(200).json({
      success: true,
      data: formatAnnouncementResponse(announcement, resolvedUsers),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch announcement',
      error: error.message,
    });
  }
};

// @desc    Delete announcement by ID
// @route   DELETE /api/admin/announcement/:id
// @access  Private / Super Admin
const deleteAdminAnnouncement = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({
        success: false,
        message: 'Invalid announcement ID',
      });
    }

    const deleted = await Announcement.findOneAndDelete({ _id: id });
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Announcement not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Announcement deleted successfully',
      data: { id },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete announcement',
      error: error.message,
    });
  }
};

module.exports = {
  createAdminAnnouncement,
  getAdminAnnouncements,
  getAdminAnnouncementById,
  deleteAdminAnnouncement,
};
