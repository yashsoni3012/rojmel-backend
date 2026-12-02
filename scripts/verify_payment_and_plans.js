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

  // 1. Update all existing users to have paymentStatus: 'completed'
  const uRes = await User.updateMany(
    { $or: [{ paymentStatus: { $exists: false } }, { paymentStatus: null }] },
    { $set: { paymentStatus: 'completed' } }
  );
  console.log('Existing users updated with paymentStatus=completed:', uRes.modifiedCount);

  const server = app.listen(0);
  const base = 'http://localhost:' + server.address().port;

  try {
    // 2. Test GET /api/subscription/plans (public + logged in)
    const plansPublicRes = await fetch(base + '/api/subscription/plans');
    const plansPublic = await plansPublicRes.json();
    const hasCanApply = plansPublic.data.some((p) => 'canApply' in p);
    const allHaveIsActive = plansPublic.data.every((p) => typeof p.isActive === 'boolean');
    console.log('Public /plans -> hasCanApply:', hasCanApply, '| allHaveIsActive:', allHaveIsActive);

    // Logged in user (ID 1 has received the Free Plan)
    const token1 = generateToken(1, 'admin');
    const plansAuthRes = await fetch(base + '/api/subscription/plans', {
      headers: { Authorization: 'Bearer ' + token1 },
    });
    const plansAuth = await plansAuthRes.json();
    const freePlanAuth = plansAuth.data.find((p) => p.code === 'free');
    console.log('Auth /plans (user 1) -> Free Plan isActive:', freePlanAuth.isActive, '| hasCanApply:', 'canApply' in freePlanAuth);

    // 3. Test POST /api/auth/register with pending & cancelled & completed
    const baseBody = {
      ownerName: 'Test Payment User',
      mobile: '9876543211',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
      shopName: 'Test Shop',
      businessType: 'Retail Shop',
      city: 'Surat',
      planId: 2,
    };

    const pendingEmail = 'pay_pending_' + Date.now() + '@example.com';
    const pendingRes = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseBody, email: pendingEmail, paymentStatus: 'pending' }),
    });
    const pendingUserInDb = await User.findOne({ email: pendingEmail });
    console.log('Register pending -> status:', pendingRes.status, '| userCreated:', !!pendingUserInDb);

    const cancelEmail = 'pay_cancel_' + Date.now() + '@example.com';
    const cancelRes = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseBody, email: cancelEmail, paymentStatus: 'cancelled' }),
    });
    const cancelUserInDb = await User.findOne({ email: cancelEmail });
    console.log('Register cancelled -> status:', cancelRes.status, '| userCreated:', !!cancelUserInDb);

    const okEmail = 'pay_ok_' + Date.now() + '@example.com';
    const okRes = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseBody, email: okEmail, paymentStatus: 'completed' }),
    });
    const okJson = await okRes.json();
    console.log(
      'Register completed -> status:',
      okRes.status,
      '| paymentStatus:',
      okJson.data?.paymentStatus,
      '| plan:',
      okJson.data?.currentPlan,
      '| subStatus:',
      okJson.data?.subscription?.status
    );

    if (okJson.data?._id) {
      await User.deleteOne({ _id: okJson.data._id });
      await Subscription.deleteMany({ user: okJson.data._id });
    }
  } finally {
    server.close();
    await mongoose.disconnect();
  }
})();
