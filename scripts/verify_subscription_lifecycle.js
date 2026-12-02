process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');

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
  let testPlanId = null;

  try {
    console.log('=== 1. REGISTER WITH 30-DAY FREE PLAN ===');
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
    assert(regJson.data?.currentPlan === 'Free Plan', `Allotted Free Plan (${regJson.data?.currentPlan})`);
    assert(regJson.data?.paymentStatus === 'completed', `Initial paymentStatus is completed (${regJson.data?.paymentStatus})`);
    assert(regJson.data?.subscription?.status === 'active', `Subscription status is active`);
    assert(regJson.data?.subscription?.durationDays === 30, `Free Plan duration is 30 days`);
    assert(
      new Date(regJson.data.subscription.endDate).getTime() -
        new Date(regJson.data.subscription.startDate).getTime() === 30 * 24 * 60 * 60 * 1000,
      'Free Plan endDate is exactly 30 days after its startDate'
    );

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
    assert(freePlan?.isActive === true && freePlan?.trialAlreadyUsed === true, `Free Plan remains active and is marked as used`);

    console.log('\n=== 3. CHECK 7-DAY AND 3-DAY EXPIRY TRACKING ===');
    await Subscription.updateMany(
      { user: testUserId },
      { endDate: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000) }
    );
    const sevenDayJson = await (await fetch(`${base}/api/subscription/my-subscription`, {
      headers: { Cookie: `token=${cookieToken}` },
    })).json();
    assert(sevenDayJson.data?.isExpiringIn7Days === true && sevenDayJson.data?.isExpiringIn3Days === false, 'Subscription is tracked within 7 days');

    await Subscription.updateMany(
      { user: testUserId },
      { endDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000) }
    );
    const threeDayJson = await (await fetch(`${base}/api/subscription/my-subscription`, {
      headers: { Cookie: `token=${cookieToken}` },
    })).json();
    assert(threeDayJson.data?.isExpiringIn7Days === true && threeDayJson.data?.isExpiringIn3Days === true, 'Subscription is tracked within 3 days');

    console.log('\n=== 4. SIMULATE PLAN EXPIRY ===');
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
    assert(profExpJson.data?.isActive === true, `Account remains active after the subscription expires`);

    console.log('\n=== 5. PURCHASE A PAID PLAN AFTER FREE PLAN EXPIRY ===');
    testPlanId = await SubscriptionPlan.getNextPlanId();
    await SubscriptionPlan.create({
      _id: testPlanId,
      name: 'Lifecycle Paid Plan',
      code: `lifecycle-${Date.now()}`,
      price: 69,
      duration: '30 Days',
      durationDays: 30,
      billingCycle: 'monthly',
      isActive: true,
    });
    const purRes = await fetch(`${base}/api/subscription/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `token=${cookieToken}` },
      body: JSON.stringify({
        planId: testPlanId,
        paymentMethod: 'upi',
        paymentStatus: 'completed',
        autoActivate: true,
      }),
    });
    const purJson = await purRes.json();
    assert(purRes.status === 201 && purJson.data?.isActive === true && purJson.data?.paymentStatus === 'completed', `Purchased paid plan -> isActive=true, paymentStatus=completed`);

    const userAfterPur = await User.findById(testUserId);
    assert(userAfterPur.planId === testPlanId && userAfterPur.currentPlan === 'Lifecycle Paid Plan' && userAfterPur.paymentStatus === 'completed', `User in MongoDB synced to the paid plan`);

    const profPurRes = await fetch(`${base}/api/auth/profile`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    const profPurJson = await profPurRes.json();
    assert(profPurJson.data?.currentPlan === 'Lifecycle Paid Plan' && profPurJson.data?.paymentStatus === 'completed' && profPurJson.data?.subscription?.isActive === true, `GET /api/auth/profile shows the paid plan as active`);
  } finally {
    if (testUserId) {
      await User.deleteOne({ _id: testUserId });
      await Subscription.deleteMany({ user: testUserId });
    }
    if (testPlanId) await SubscriptionPlan.deleteOne({ _id: testPlanId });
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== LIFECYCLE TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
})();
