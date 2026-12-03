const test = require('node:test');
const assert = require('node:assert/strict');
const Announcement = require('../models/Announcement');
const {
  getMyNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} = require('../controllers/userNotificationController');

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const stubAnnouncementFind = (docs) => ({
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  lean: async () => docs,
});

test('getMyNotifications scopes results to target=all or current userId and tracks unreadCount', async () => {
  const originalFind = Announcement.find;
  const originalCountDocuments = Announcement.countDocuments;
  const capturedQueries = [];
  const sampleDocs = [
    {
      _id: 2,
      title: 'Personal Notice',
      message: 'For user 6',
      target: 'selected',
      userIds: [6],
      readBy: [6],
      createdAt: new Date('2026-12-03T10:00:00.000Z'),
    },
    {
      _id: 1,
      title: 'Global Update',
      message: 'For everyone',
      target: 'all',
      userIds: [3, 6, 23, 24],
      readBy: [],
      createdAt: new Date('2026-12-03T09:00:00.000Z'),
    },
  ];

  Announcement.find = (query) => {
    capturedQueries.push(query);
    return stubAnnouncementFind(sampleDocs);
  };
  let countCall = 0;
  Announcement.countDocuments = async () => {
    countCall += 1;
    // totalItems=2, unreadCount=1, totalCount=2
    return countCall === 2 ? 1 : 2;
  };

  try {
    const res = createResponse();
    await getMyNotifications({ user: { _id: 6 }, query: {} }, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedQueries[0], {
      $or: [{ target: 'all' }, { userIds: 6 }],
    });
    assert.equal(res.body.unreadCount, 1);
    assert.equal(res.body.totalCount, 2);
    assert.equal(res.body.data.length, 2);
    assert.equal(res.body.data[0].isRead, true);
    assert.equal(res.body.data[1].isRead, false);
  } finally {
    Announcement.find = originalFind;
    Announcement.countDocuments = originalCountDocuments;
  }
});

test('getUnreadNotificationCount returns unread and total counts for user', async () => {
  const originalCountDocuments = Announcement.countDocuments;
  let calls = 0;
  Announcement.countDocuments = async () => {
    calls += 1;
    return calls === 1 ? 2 : 5;
  };

  try {
    const res = createResponse();
    await getUnreadNotificationCount({ user: { _id: 23 } }, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      success: true,
      unreadCount: 2,
      totalCount: 5,
    });
  } finally {
    Announcement.countDocuments = originalCountDocuments;
  }
});

test('markNotificationAsRead updates readBy only for visible notifications and returns updated unreadCount', async () => {
  const originalFindOneAndUpdate = Announcement.findOneAndUpdate;
  const originalCountDocuments = Announcement.countDocuments;
  let capturedFilter;

  Announcement.findOneAndUpdate = (filter) => {
    capturedFilter = filter;
    return {
      lean: async () => ({
        _id: 2,
        title: 'Notice',
        message: 'Body',
        target: 'selected',
        readBy: [6],
      }),
    };
  };
  let calls = 0;
  Announcement.countDocuments = async () => {
    calls += 1;
    return calls === 1 ? 0 : 2;
  };

  try {
    const res = createResponse();
    await markNotificationAsRead({ user: { _id: 6 }, params: { id: '2' } }, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedFilter, {
      $and: [{ _id: 2 }, { $or: [{ target: 'all' }, { userIds: 6 }] }],
    });
    assert.equal(res.body.unreadCount, 0);
    assert.equal(res.body.data.isRead, true);

    Announcement.findOneAndUpdate = () => ({ lean: async () => null });
    const notFoundRes = createResponse();
    await markNotificationAsRead({ user: { _id: 24 }, params: { id: '99' } }, notFoundRes);
    assert.equal(notFoundRes.statusCode, 404);
  } finally {
    Announcement.findOneAndUpdate = originalFindOneAndUpdate;
    Announcement.countDocuments = originalCountDocuments;
  }
});

test('markAllNotificationsAsRead marks all unread visible announcements as read', async () => {
  const originalUpdateMany = Announcement.updateMany;
  const originalCountDocuments = Announcement.countDocuments;

  Announcement.updateMany = async () => ({ modifiedCount: 3 });
  Announcement.countDocuments = async () => 3;

  try {
    const res = createResponse();
    await markAllNotificationsAsRead({ user: { _id: 23 } }, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      success: true,
      message: 'All notifications marked as read',
      unreadCount: 0,
      totalCount: 3,
      modifiedCount: 3,
    });
  } finally {
    Announcement.updateMany = originalUpdateMany;
    Announcement.countDocuments = originalCountDocuments;
  }
});
