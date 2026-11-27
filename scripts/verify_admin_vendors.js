process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const generateToken = require('../utils/generateToken');

(async () => {
  if (mongoose.connection.readyState !== 1) {
    await new Promise((r) => mongoose.connection.once('open', r));
  }

  // 1. Backfill existing users with approveStatus: 'approve'
  const bf = await User.updateMany(
    { $or: [{ approveStatus: { $exists: false } }, { approveStatus: null }] },
    { $set: { approveStatus: 'approve' } }
  );
  console.log('Backfilled existing users with approveStatus=approve:', bf.modifiedCount);

  const server = app.listen(0);
  const base = 'http://localhost:' + server.address().port;
  const superToken = generateToken(3, 'super_admin');
  let passed = 0;
  let failed = 0;

  function assert(cond, msg) {
    if (cond) {
      console.log('  [PASS]', msg);
      passed++;
    } else {
      console.error('  [FAIL]', msg);
      failed++;
    }
  }

  let testUserId = null;

  try {
    // 2. Register new vendor -> approveStatus defaults to 'pending'
    const email = `vendor_test_${Date.now()}@example.com`;
    const uniqueMobile = String(Math.floor(7000000000 + Math.random() * 2999999999));
    const regRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerName: 'Darshan Patel',
        email,
        mobile: uniqueMobile,
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
        shopName: 'ahm',
        businessType: 'Grocery / Kirana Store',
        city: 'ahm',
        address: 'ahm',
      }),
    });
    const regJson = await regRes.json();
    if (regRes.status !== 201) console.log('regRes error:', regRes.status, regJson);
    testUserId = regJson.data?._id;
    assert(regRes.status === 201 && regJson.data?.approveStatus === 'pending', `New registered user defaults to approveStatus='pending' (id: ${testUserId})`);

    // 3. GET /api/admin/all-users -> clean summary fields
    const listRes = await fetch(`${base}/api/admin/all-users`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    const listJson = await listRes.json();
    const item = (listJson.data || []).find((u) => u._id === testUserId);
    const listKeys = item ? Object.keys(item).sort() : [];
    assert(
      listRes.status === 200 &&
        item &&
        listKeys.join(',') === ['_id', 'approveStatus', 'createdAt', 'email', 'mobile', 'ownerName', 'shopName'].join(','),
      `GET /api/admin/all-users returns exact summary keys: [${listKeys.join(', ')}]`
    );

    // 4. GET /api/admin/all-users/:id -> full detail format
    const detRes = await fetch(`${base}/api/admin/all-users/${testUserId}`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    const detJson = await detRes.json();
    const d = detJson.data || {};
    assert(
      detRes.status === 200 &&
        d._id === testUserId &&
        d.userId === testUserId &&
        d.businessType === 'Grocery / Kirana Store' &&
        d.city === 'ahm' &&
        d.address === 'ahm' &&
        d.approveStatus === 'pending' &&
        d.updatedAt,
      `GET /api/admin/all-users/${testUserId} returns complete user detail schema`
    );

    // 5. Approve & Reject
    const appRes = await fetch(`${base}/api/admin/all-users/${testUserId}/approve`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ approveStatus: 'approve' }),
    });
    const appJson = await appRes.json();
    assert(appRes.status === 200 && appJson.data?.approveStatus === 'approve', `PATCH /api/admin/all-users/${testUserId}/approve sets 'approve'`);

    const rejRes = await fetch(`${base}/api/admin/all-users/${testUserId}/approve`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ approveStatus: 'rejected' }),
    });
    const rejJson = await rejRes.json();
    assert(rejRes.status === 200 && rejJson.data?.approveStatus === 'rejected', `PATCH /api/admin/all-users/${testUserId}/approve sets 'rejected'`);

    // 6. Edit vendor
    const editRes = await fetch(`${base}/api/admin/all-users/${testUserId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ ownerName: 'Darshan Updated', city: 'Surat', approveStatus: 'approve' }),
    });
    const editJson = await editRes.json();
    assert(
      editRes.status === 200 && editJson.data?.ownerName === 'Darshan Updated' && editJson.data?.city === 'Surat' && editJson.data?.approveStatus === 'approve',
      `PATCH /api/admin/all-users/${testUserId} updates vendor details`
    );

    // 7. Delete vendor
    const delRes = await fetch(`${base}/api/admin/all-users/${testUserId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    const deletedCheck = await User.findById(testUserId);
    assert(delRes.status === 200 && !deletedCheck, `DELETE /api/admin/all-users/${testUserId} deletes vendor`);
    testUserId = null;
  } finally {
    if (testUserId) {
      await User.deleteOne({ _id: testUserId });
      await Subscription.deleteMany({ user: testUserId });
    }
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== ADMIN VENDOR MANAGEMENT TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
})();
