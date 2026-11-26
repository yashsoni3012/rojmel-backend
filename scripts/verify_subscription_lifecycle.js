process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');
const Subscription = require('../models/Subscription');

(async () => {
  if (mongoose.connection.readyState !== 1) {
    await new Promise((r) => mongoose.connection.once('open', r));
  }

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

  let testUserId = null;

  try {
    console.log('=== 1. REGISTER WITH FREE TRIAL ===');
    const email = `lifecycle_${Date.now()}@example.com`;
    const regRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerName: 'Lifecycle Vendor',
        email,
        mobile: '9876501234',
        password: 'StrongPassword@123',
        confirmPassword: 'StrongPassword@123',
        shopName: 'Lifecycle Store',
        businessType: 'Retail Shop',
        city: 'Rajkot',
      }),
    });
    const regJson = await regRes.json();
    const setCookie = regRes.headers.get('set-cookie') || '';
    const tokenMatch = setCookie.match(/token=([^;]+)/);
    const cookieToken = tokenMatch ? tokenMatch[1] : '';
    testUserId = regJson.data?._id;

    assert(regRes.status === 201, `User registered (status: ${regRes.status}, id: ${testUserId})`);
    assert(regJson.data?.currentPlan === 'Free Trial', `Allotted Free Trial plan (${regJson.data?.currentPlan})`);
    assert(regJson.data?.paymentStatus === 'completed', `Initial paymentStatus is completed (${regJson.data?.paymentStatus})`);
    assert(regJson.data?.subscription?.status === 'active', `Subscription status is active`);

    console.log('\n=== 2. CHECK MY-SUBSCRIPTION & PLANS ===');
    const mySubRes = await fetch(`${base}/api/subscription/my-subscription`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const mySubJson = await mySubRes.json();
    const keys = Object.keys(mySubJson.data || {});
    assert(
      keys.indexOf('startDate') > keys.indexOf('popupMessage') && keys.indexOf('endDate') > keys.indexOf('popupMessage'),
      `startDate & endDate appear after popupMessage`
    );
    assert(mySubJson.data?.isActive === true && mySubJson.data?.paymentStatus === 'completed', `my-subscription isActive=true, paymentStatus=completed`);

    const plansRes = await fetch(`${base}/api/subscription/plans`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const plansJson = await plansRes.json();
    const freePlan = plansJson.data.find((p) => p.code === 'free');
    const monthlyPlan = plansJson.data.find((p) => p.code === 'monthly');
    assert(freePlan?.isActive === false && !('canApply' in freePlan), `Free Trial isActive=false after use (no canApply)`);
    assert(monthlyPlan?.isActive === true, `Monthly plan isActive=true`);

    console.log('\n=== 3. SIMULATE PLAN EXPIRY -> AUTOMATIC PENDING ===');
    await Subscription.updateMany({ user: testUserId }, { endDate: new Date(Date.now() - 24 * 60 * 60 * 1000) });

    const expSubRes = await fetch(`${base}/api/subscription/my-subscription`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const expSubJson = await expSubRes.json();
    assert(expSubJson.data?.status === 'expired' && expSubJson.data?.isActive === false, `Expired subscription returns status=expired, isActive=false`);
    assert(expSubJson.data?.paymentStatus === 'pending', `Expired subscription paymentStatus automatically set to pending`);

    const userAfterExp = await User.findById(testUserId);
    assert(userAfterExp.paymentStatus === 'pending', `User.paymentStatus in MongoDB automatically updated to pending`);

    const profExpRes = await fetch(`${base}/api/auth/profile`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const profExpJson = await profExpRes.json();
    assert(profExpJson.data?.paymentStatus === 'pending' && profExpJson.data?.subscription?.isActive === false, `GET /api/auth/profile reflects pending & isActive=false`);

    console.log('\n=== 4. RE-PURCHASE MONTHLY (₹69) FROM PANEL ===');
    const purRes = await fetch(`${base}/api/subscription/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `token=${cookieToken}` },
      body: JSON.stringify({
        planId: 2,
        paymentMethod: 'upi',
        paymentStatus: 'completed',
        autoActivate: true,
      }),
    });
    const purJson = await purRes.json();
    assert(purRes.status === 201 && purJson.data?.isActive === true && purJson.data?.paymentStatus === 'completed', `Purchased Monthly plan -> isActive=true, paymentStatus=completed`);

    const userAfterPur = await User.findById(testUserId);
    assert(userAfterPur.planId === 2 && userAfterPur.currentPlan === 'Monthly' && userAfterPur.paymentStatus === 'completed', `User in MongoDB synced to planId=2, Monthly, paymentStatus=completed`);

    const profPurRes = await fetch(`${base}/api/auth/profile`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const profPurJson = await profPurRes.json();
    assert(profPurJson.data?.currentPlan === 'Monthly' && profPurJson.data?.paymentStatus === 'completed' && profPurJson.data?.subscription?.isActive === true, `GET /api/auth/profile shows Monthly, paymentStatus=completed, isActive=true`);
  } finally {
    if (testUserId) {
      await User.deleteOne({ _id: testUserId });
      await Subscription.deleteMany({ user: testUserId });
    }
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== LIFECYCLE TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
})();
