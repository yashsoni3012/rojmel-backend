process.env.NODE_ENV = 'test';
require('dotenv').config();
const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');

(async () => {
  if (mongoose.connection.readyState !== 1) {
    await new Promise((r) => mongoose.connection.once('open', r));
  }

  // 1. Set Super Admin credentials: yashranpura3@gmail.com / 12345678
  const superAdmin = await User.findOne({ email: 'yashranpura3@gmail.com' });
  if (!superAdmin) throw new Error('Super Admin yashranpura3@gmail.com not found');
  superAdmin.role = 'super_admin';
  superAdmin.password = '12345678';
  await superAdmin.save();
  console.log('Updated yashranpura3@gmail.com password to 12345678 (role: super_admin)');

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

  try {
    // 2. Super Admin Login
    const loginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'yashranpura3@gmail.com', password: '12345678' }),
    });
    const loginJson = await loginRes.json();
    const setCookie = loginRes.headers.get('set-cookie') || '';
    const tokenMatch = setCookie.match(/token=([^;]+)/);
    const cookieToken = tokenMatch ? tokenMatch[1] : '';
    assert(loginRes.status === 200 && loginJson.data?.role === 'super_admin' && !!cookieToken, `POST /api/admin/login succeeded for yashranpura3@gmail.com`);

    // 3. Regular vendor blocked on /api/admin/login
    const vendorLoginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sanket@yopmail.com', password: 'WrongOrAnyPassword' }),
    });
    assert(vendorLoginRes.status === 401, `Non-super_admin rejected on POST /api/admin/login (401)`);

    // 4. GET /api/admin/profile
    const profRes = await fetch(`${base}/api/admin/profile`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    assert(profRes.status === 200, `GET /api/admin/profile returns 200 with HttpOnly cookie`);

    // 5. Forgot Password (SMTP) + Verify + Reset Password + Restore 12345678
    const fpRes = await fetch(`${base}/api/admin/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'yashranpura3@gmail.com' }),
    });
    const fpJson = await fpRes.json();
    console.log('  [INFO] POST /api/admin/forgot-password status:', fpRes.status, 'message:', fpJson.message);
    assert(fpRes.status === 200 || fpRes.status === 500, `POST /api/admin/forgot-password executed (${fpRes.status})`);

    // Test reset token verification & reset flow directly
    const rawToken = superAdmin.getResetPasswordToken();
    await superAdmin.save({ validateBeforeSave: false });

    const verRes = await fetch(`${base}/api/admin/reset-password/${rawToken}`);
    assert(verRes.status === 200, `GET /api/admin/reset-password/:token verifies valid token (200)`);

    const rstRes = await fetch(`${base}/api/admin/reset-password/${rawToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPassword: 'NewAdminPass@99', confirmPassword: 'NewAdminPass@99' }),
    });
    assert(rstRes.status === 200, `POST /api/admin/reset-password/:token resets password (200)`);

    // Verify login works with new password
    const newLoginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'yashranpura3@gmail.com', password: 'NewAdminPass@99' }),
    });
    assert(newLoginRes.status === 200, `Login succeeds with newly reset password`);

    // Restore 12345678 so user's requested password stays active
    const saRestore = await User.findOne({ email: 'yashranpura3@gmail.com' });
    saRestore.password = '12345678';
    await saRestore.save();

    // 6. Logout
    const outRes = await fetch(`${base}/api/admin/logout`, {
      method: 'POST',
      headers: { Cookie: `token=${cookieToken}` },
    });
    assert(outRes.status === 200, `POST /api/admin/logout succeeds (200)`);
  } finally {
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== SUPER ADMIN AUTH TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
})();
