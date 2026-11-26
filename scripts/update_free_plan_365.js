process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const User = require('../models/User');

(async () => {
  if (mongoose.connection.readyState !== 1) {
    await new Promise((r) => mongoose.connection.once('open', r));
  }

  // 1. Update Free Trial plan in subscriptionplans collection to 365 days
  await SubscriptionPlan.updateOne(
    { _id: 1 },
    {
      $set: {
        duration: '365 Days',
        durationDays: 365,
        badge: '365 Days Free',
        description: '365 days free access (1 full year)',
      },
    }
  );
  console.log('Updated SubscriptionPlan _id:1 to 365 Days');

  // 2. Extend existing active Free Trial subscriptions to 365 days from startDate
  const freeSubs = await Subscription.find({ plan: 1, status: 'active' });
  for (const s of freeSubs) {
    const baseStart = s.startDate ? new Date(s.startDate) : new Date();
    s.endDate = new Date(baseStart.getTime() + 365 * 24 * 60 * 60 * 1000);
    await s.save();
  }
  console.log('Extended', freeSubs.length, 'active Free Trial subscriptions to 365 days');

  // 3. Test new registration gets 365 days
  const server = app.listen(0);
  const base = 'http://localhost:' + server.address().port;
  const email = 'free365_' + Date.now() + '@example.com';
  const res = await fetch(base + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ownerName: 'Free 365 Tester',
      email,
      mobile: '9876543288',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
      shopName: 'Free 365 Shop',
      businessType: 'Retail Shop',
      city: 'Surat',
    }),
  });
  const j = await res.json();
  console.log(
    'Register Free Plan -> status:',
    res.status,
    '| plan:',
    j.data?.currentPlan,
    '| remainingDays:',
    j.data?.subscription?.remainingDays,
    '| paymentStatus:',
    j.data?.paymentStatus
  );

  if (j.data?._id) {
    await User.deleteOne({ _id: j.data._id });
    await Subscription.deleteMany({ user: j.data._id });
  }
  server.close();
  await mongoose.disconnect();
})();
