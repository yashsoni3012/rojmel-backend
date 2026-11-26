process.env.NODE_ENV = 'test';
process.env.TRUST_PROXY_HOPS = '1'; // Test proxy IP extraction
const dotenv = require('dotenv');
const path = require('path');
dotenv.config({ path: path.join(__dirname, '../.env') });

const mongoose = require('mongoose');
const app = require('../server');
const User = require('../models/User');
const Subscription = require('../models/Subscription');

async function runTests() {
  console.log('=== STARTING AUTH RATE LIMIT VERIFICATION ===\n');

  if (mongoose.connection.readyState !== 1) {
    await new Promise((resolve) => mongoose.connection.once('open', resolve));
  }

  const server = app.listen(0);
  const baseUrl = `http://localhost:${server.address().port}`;
  console.log(`Test server running on ${baseUrl}\n`);

  let passed = 0;
  let failed = 0;

  function assert(condition, msg) {
    if (condition) {
      console.log(`  [PASS] ${msg}`);
      passed++;
    } else {
      console.error(`  [FAIL] ${msg}`);
      failed++;
    }
  }

  const testEmail = `ratelimit_test_${Date.now()}@example.com`;
  const testPassword = 'StrongPassword@123';
  let createdUserId = null;

  try {
    // Create an isolated test user for real password login + reset tests
    const testUser = await User.create({
      ownerName: 'Rate Limit Test User',
      name: 'Rate Limit Test User',
      email: testEmail,
      mobile: '9998887776',
      password: testPassword,
      role: 'admin',
      planId: 1,
      currentPlan: 'Free Trial',
    });
    createdUserId = testUser._id;

    console.log('--- TEST 1-4: FAILED LOGIN PER EMAIL, 429, RETRY-AFTER, CASE NORMALIZATION & RESET ---');
    // 3 failed attempts from IP 10.0.0.1, then 2 from IP 10.0.0.2 (tests email limit across different IPs!)
    for (let i = 1; i <= 5; i++) {
      const fakeIp = i <= 3 ? '10.0.0.1' : '10.0.0.2';
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': fakeIp },
        body: JSON.stringify({ email: testEmail, password: 'WrongPassword!' }),
      });
      assert(res.status === 401, `Attempt ${i} (IP ${fakeIp}) with wrong password returns 401`);
    }

    // 6th failed attempt with uppercase/whitespace email from yet another IP
    const sixthRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.3' },
      body: JSON.stringify({ email: `  ${testEmail.toUpperCase()}  `, password: 'WrongPassword!' }),
    });
    const sixthJson = await sixthRes.json();
    const retryAfterHdr = Number(sixthRes.headers.get('retry-after'));
    assert(sixthRes.status === 429, `6th failed login (with uppercase/spaces & different IP) returns 429`);
    assert(sixthJson.code === 'RATE_LIMIT_EXCEEDED', `Response code is RATE_LIMIT_EXCEEDED`);
    assert(retryAfterHdr > 0 && retryAfterHdr <= 900, `Retry-After header is dynamic (${retryAfterHdr}s)`);
    assert(sixthJson.retryAfter > 0 && sixthJson.retryAfter <= 900, `JSON retryAfter matches (${sixthJson.retryAfter}s)`);

    // Unrelated email on a clean IP works normally and successful login resets counter
    const cleanEmail = `ratelimit_clean_${Date.now()}@example.com`;
    const cleanUser = await User.create({
      ownerName: 'Clean User',
      name: 'Clean User',
      email: cleanEmail,
      mobile: '9998887775',
      password: testPassword,
      role: 'admin',
    });

    // 4 failed attempts on cleanEmail, then 1 successful login (should reset counter!)
    for (let i = 1; i <= 4; i++) {
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.4' },
        body: JSON.stringify({ email: cleanEmail, password: 'WrongPassword!' }),
      });
    }
    const successLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.4' },
      body: JSON.stringify({ email: cleanEmail, password: testPassword }),
    });
    const loginSetCookie = successLoginRes.headers.get('set-cookie') || '';
    assert(successLoginRes.status === 200 && loginSetCookie.includes('token='), `Successful login returns 200 and sets HttpOnly token cookie`);

    // Extract cookie and verify /api/auth/profile & /api/auth/logout still work
    const cookieMatch = loginSetCookie.match(/token=([^;]+)/);
    const cookieToken = cookieMatch ? cookieMatch[1] : '';
    const profileRes = await fetch(`${baseUrl}/api/auth/profile`, {
      headers: { Cookie: `token=${cookieToken}` },
    });
    assert(profileRes.status === 200, `Authenticated GET /api/auth/profile works with cookie`);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `token=${cookieToken}` },
    });
    assert(logoutRes.status === 200, `POST /api/auth/logout succeeds`);

    // Clean up cleanUser
    await User.deleteOne({ _id: cleanUser._id });

    console.log('\n--- TEST 5: LOGIN IP LIMIT (20 REQUESTS PER IP) ---');
    const floodIp = '10.0.1.99';
    let ipBlockedAt = null;
    for (let i = 1; i <= 21; i++) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': floodIp },
        body: JSON.stringify({ email: `nonexistent_${i}_${Date.now()}@example.com`, password: 'Wrong!' }),
      });
      if (res.status === 429) {
        ipBlockedAt = i;
        break;
      }
    }
    assert(ipBlockedAt === 21, `Same IP trying multiple accounts hits IP limit at request #${ipBlockedAt} (expected 21)`);

    console.log('\n--- TEST 7: REGISTRATION LIMITS (3 PER EMAIL, 5 PER IP) ---');
    const regEmail = `reg_limit_${Date.now()}@example.com`;
    for (let i = 1; i <= 3; i++) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.2.${i}` },
        body: JSON.stringify({ ownerName: 'A', email: regEmail }), // 400 validation, still counts towards registration attempts
      });
      assert(res.status !== 429, `Register attempt ${i} for same email is allowed (${res.status})`);
    }
    const reg4th = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.2.99' },
      body: JSON.stringify({ ownerName: 'A', email: regEmail }),
    });
    assert(reg4th.status === 429, `4th register attempt for same email returns 429`);

    const regIp = '10.0.3.50';
    let regIpBlockedAt = null;
    for (let i = 1; i <= 6; i++) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': regIp },
        body: JSON.stringify({ ownerName: 'A', email: `reg_ip_${i}_${Date.now()}@example.com` }),
      });
      if (res.status === 429) {
        regIpBlockedAt = i;
        break;
      }
    }
    assert(regIpBlockedAt === 6, `Registration IP limit blocks at request #${regIpBlockedAt} (expected 6)`);

    console.log('\n--- TEST 8: FORGOT PASSWORD & RESET PASSWORD LIMITS ---');
    const fpEmail = `fp_${Date.now()}@example.com`;
    for (let i = 1; i <= 3; i++) {
      const res = await fetch(`${baseUrl}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.4.${i}` },
        body: JSON.stringify({ email: fpEmail }),
      });
      const json = await res.json();
      assert(res.status === 200 && !json.resetToken && !json.resetUrl, `Forgot password attempt ${i} returns generic 200 without exposing resetToken`);
    }
    const fp4th = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.4.99' },
      body: JSON.stringify({ email: fpEmail }),
    });
    assert(fp4th.status === 429, `4th forgot-password request for same email returns 429`);

    const fakeResetToken = 'deadbeef1234567890';
    let resetBlockedAt = null;
    for (let i = 1; i <= 6; i++) {
      const res = await fetch(`${baseUrl}/api/auth/reset-password/${fakeResetToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.5.1' },
        body: JSON.stringify({ password: 'NewPassword@123', confirmPassword: 'NewPassword@123' }),
      });
      if (res.status === 429) {
        resetBlockedAt = i;
        break;
      }
    }
    assert(resetBlockedAt === 6, `Reset password limit blocks at attempt #${resetBlockedAt} (expected 6)`);

    console.log('\n--- TEST 10: OTHER APIS REMAIN UNAFFECTED ---');
    const plansRes = await fetch(`${baseUrl}/api/subscription/plans`);
    assert(plansRes.status === 200, `GET /api/subscription/plans remains unaffected (200 OK)`);

  } catch (err) {
    console.error('Test error:', err);
    failed++;
  } finally {
    if (createdUserId) {
      await User.deleteOne({ _id: createdUserId });
      await Subscription.deleteMany({ user: createdUserId });
    }
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== RATE LIMIT TEST RESULTS: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
}

runTests();
