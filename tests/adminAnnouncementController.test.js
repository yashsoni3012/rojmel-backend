const test = require('node:test');
const assert = require('node:assert/strict');
const Announcement = require('../models/Announcement');
const User = require('../models/User');
const {
  createAdminAnnouncement,
  getAdminAnnouncements,
  deleteAdminAnnouncement,
} = require('../controllers/adminAnnouncementController');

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

const stubUserQuery = (users) => ({
  select() {
    return this;
  },
  sort() {
    return this;
  },
  lean: async () => users,
});

test('createAdminAnnouncement snapshots all users with id, username, title, and message', async () => {
  const originalFind = User.find;
  const originalCreate = Announcement.create;
  const recipients = [
    { _id: 4, role: 'admin', username: 'yash_store', ownerName: 'Yash Ranpura' },
    { _id: 9, role: 'vendor', name: 'Sanket Patel' },
    { _id: 11, role: 'super_admin', username: 'super' },
  ];
  let query;
  let savedAnnouncement;

  User.find = (value) => {
    query = value;
    return stubUserQuery(recipients);
  };
  Announcement.create = async (announcement) => {
    savedAnnouncement = announcement;
    return { ...announcement, _id: 7, createdAt: new Date('2026-12-03T08:00:00.000Z') };
  };

  try {
    const response = createResponse();
    await createAdminAnnouncement(
      {
        body: { title: '  Update  ', message: '  Details  ', target: 'all' },
        user: { _id: 1 },
      },
      response
    );

    assert.deepEqual(query, {});
    assert.equal(response.statusCode, 201);
    assert.deepEqual(savedAnnouncement, {
      title: 'Update',
      message: 'Details',
      description: 'Details',
      target: 'all',
      userIds: [4, 9, 11],
      users: [
        { id: 4, username: 'yash_store' },
        { id: 9, username: 'Sanket Patel' },
        { id: 11, username: 'super' },
      ],
      createdBy: 1,
    });
    assert.equal(response.body.data.title, 'Update');
    assert.equal(response.body.data.message, 'Details');
    assert.equal(response.body.data.recipientCount, 3);
    assert.deepEqual(response.body.data.users, [
      { id: 4, username: 'yash_store' },
      { id: 9, username: 'Sanket Patel' },
      { id: 11, username: 'super' },
    ]);
  } finally {
    User.find = originalFind;
    Announcement.create = originalCreate;
  }
});

test('createAdminAnnouncement accepts selected vendor IDs or user objects and rejects unknown IDs', async () => {
  const originalFind = User.find;
  const originalCreate = Announcement.create;
  let createCount = 0;
  let query;

  User.find = (value) => {
    query = value;
    return stubUserQuery([
      { _id: 4, username: 'user4' },
      { _id: 9, ownerName: 'user9' },
    ]);
  };
  Announcement.create = async (announcement) => {
    createCount += 1;
    return { ...announcement, _id: 8 };
  };

  try {
    const response = createResponse();
    await createAdminAnnouncement(
      {
        body: {
          title: 'Update',
          message: 'Selected announcement',
          target: 'selected',
          users: [{ id: 4 }, '9', 4],
        },
        user: { _id: 1 },
      },
      response
    );

    assert.deepEqual(query, { _id: { $in: [4, 9] } });
    assert.equal(response.statusCode, 201);
    assert.equal(response.body.data.recipientCount, 2);
    assert.deepEqual(response.body.data.users, [
      { id: 4, username: 'user4' },
      { id: 9, username: 'user9' },
    ]);

    User.find = () => stubUserQuery([{ _id: 4 }]);
    const invalidResponse = createResponse();
    await createAdminAnnouncement(
      {
        body: {
          title: 'Update',
          message: 'Details',
          target: 'selected',
          userIds: [4, 9],
        },
        user: { _id: 1 },
      },
      invalidResponse
    );
    assert.equal(invalidResponse.statusCode, 400);
    assert.equal(createCount, 1);
  } finally {
    User.find = originalFind;
    Announcement.create = originalCreate;
  }
});

test('createAdminAnnouncement requires explicit target when no users selected and rejects invalid userIds', async () => {
  const invalidBodies = [
    { title: 'Update', message: 'Details' },
    { title: 'Update', message: 'Details', target: 'selected', userIds: [] },
    { title: 'Update', message: 'Details', target: 'selected', userIds: [0] },
  ];

  for (const body of invalidBodies) {
    const response = createResponse();
    await createAdminAnnouncement({ body }, response);
    assert.equal(response.statusCode, 400);
  }
});

test('getAdminAnnouncements and deleteAdminAnnouncement return formatted users and delete cleanly', async () => {
  const originals = {
    find: Announcement.find,
    countDocuments: Announcement.countDocuments,
    findOneAndDelete: Announcement.findOneAndDelete,
    userFind: User.find,
  };

  Announcement.find = () => ({
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [
      {
        _id: 7,
        title: 'Maintenance Notice',
        description: 'Downtime at midnight',
        target: 'selected',
        userIds: [4],
        users: [],
        createdAt: new Date('2026-12-03T08:00:00.000Z'),
      },
    ],
  });
  Announcement.countDocuments = async () => 1;
  User.find = () => stubUserQuery([{ _id: 4, username: 'yash_store' }]);
  Announcement.findOneAndDelete = async (q) => (Number(q._id) === 7 ? { _id: 7 } : null);

  try {
    const listRes = createResponse();
    await getAdminAnnouncements({ query: {} }, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].title, 'Maintenance Notice');
    assert.equal(listRes.body.data[0].message, 'Downtime at midnight');
    assert.deepEqual(listRes.body.data[0].users, [{ id: 4, username: 'yash_store' }]);

    const delRes = createResponse();
    await deleteAdminAnnouncement({ params: { id: '7' } }, delRes);
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.body.data, { id: 7 });
  } finally {
    Announcement.find = originals.find;
    Announcement.countDocuments = originals.countDocuments;
    Announcement.findOneAndDelete = originals.findOneAndDelete;
    User.find = originals.userFind;
  }
});
