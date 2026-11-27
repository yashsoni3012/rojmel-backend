process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const generateToken = require('../utils/generateToken');

(async () => {
  if (mongoose.connection.readyState !== 1) {
    await new Promise((r) => mongoose.connection.once('open', r));
  }

  // 1. Backfill approveStatus on existing Subscription records
  await Subscription.updateMany(
    { approveStatus: { $exists: false }, status: { $in: ['active', 'expired'] } },
    { $set: { approveStatus: 'approve' } }
  );
  await Subscription.updateMany(
    { approveStatus: { $exists: false }, status: 'cancelled' },
    { $set: { approveStatus: 'cancel' } }
  );
  await Subscription.updateMany(
    { approveStatus: { $exists: false } },
    { $set: { approveStatus: 'pending' } }
  );
  console.log('Backfilled approveStatus on existing subscriptions.');

  const server = app.listen(0);
  const base = 'http://localhost:' + server.address().port;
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

  const createdSubIds = [];
  const vendorToken = generateToken(1, 'admin');
  const superToken = generateToken(3, 'super_admin');
  const origUser = await User.findById(1).lean();

  try {
    // 2. Vendor purchases Free Plan -> approveStatus: 'pending'
    const purRes = await fetch(`${base}/api/subscription/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendorToken}` },
      body: JSON.stringify({ planId: 1, paymentMethod: 'free' }),
    });
    const purJson = await purRes.json();
    const subId1 = purJson.data?._id;
    if (subId1) createdSubIds.push(subId1);
    assert(
      purRes.status === 201 && purJson.data?.approveStatus === 'pending' && purJson.data?.status === 'pending' && purJson.data?.isActive === false,
      `POST /api/subscription/purchase -> 201, approveStatus=pending, status=pending, isActive=false`
    );

    // 3. Regular vendor cannot approve
    const unauthAppRes = await fetch(`${base}/api/subscription/approve/${subId1}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendorToken}` },
      body: JSON.stringify({ approveStatus: 'approve' }),
    });
    assert(unauthAppRes.status === 401, `Regular vendor PATCH /api/subscription/approve/${subId1} rejected with 401`);

    // 4. Super Admin sees pending in GET /api/subscription/all
    const allRes = await fetch(`${base}/api/subscription/all?approveStatus=pending`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    const allJson = await allRes.json();
    assert(allRes.status === 200 && (allJson.data || []).some((s) => s._id === subId1), `Super Admin GET /api/subscription/all?approveStatus=pending lists sub ${subId1}`);

    // 5. Super Admin approves -> active for 365 days
    const appRes = await fetch(`${base}/api/subscription/approve/${subId1}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ approveStatus: 'approve' }),
    });
    const appJson = await appRes.json();
    assert(
      appRes.status === 200 && appJson.data?.approveStatus === 'approve' && appJson.data?.status === 'active' && appJson.data?.isActive === true && appJson.data?.remainingDays === 365,
      `Super Admin approve -> approveStatus=approve, status=active, isActive=true, remainingDays=365`
    );

    // 6. Second purchase + Super Admin cancel
    const purRes2 = await fetch(`${base}/api/subscription/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendorToken}` },
      body: JSON.stringify({ planId: 2, paymentMethod: 'upi' }),
    });
    const purJson2 = await purRes2.json();
    const subId2 = purJson2.data?._id;
    if (subId2) createdSubIds.push(subId2);

    const cancelRes = await fetch(`${base}/api/subscription/approve/${subId2}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ approveStatus: 'cancel' }),
    });
    const cancelJson = await cancelRes.json();
    assert(
      cancelRes.status === 200 && cancelJson.data?.approveStatus === 'cancel' && cancelJson.data?.status === 'cancelled' && cancelJson.data?.isActive === false,
      `Super Admin cancel -> approveStatus=cancel, status=cancelled, isActive=false`
    );
  } finally {
    if (createdSubIds.length) {
      await Subscription.deleteMany({ _id: { $in: createdSubIds } });
    }
    if (origUser) {
      await User.findByIdAndUpdate(1, {
        planId: origUser.planId,
        currentPlan: origUser.currentPlan,
        paymentStatus: origUser.paymentStatus,
      });
    }
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== APPROVE STATUS TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
})();
