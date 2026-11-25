process.env.NODE_ENV = 'test';
const dotenv = require('dotenv');
const path = require('path');
dotenv.config({ path: path.join(__dirname, '../.env') });

const mongoose = require('mongoose');
const app = require('../server');
const generateToken = require('../utils/generateToken');
const User = require('../models/User');
const Income = require('../models/Income');
const Expense = require('../models/Expense');
const Petrol = require('../models/Petrol');
const Savings = require('../models/Savings');

async function runTests() {
  console.log('=== STARTING MULTI-USER DATA ISOLATION VERIFICATION ===\n');

  // Wait for mongoose connection
  if (mongoose.connection.readyState !== 1) {
    await new Promise((resolve) => mongoose.connection.once('open', resolve));
  }

  // Start HTTP server on dynamic port
  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;
  console.log(`Test server running on ${baseUrl}\n`);

  let testPassed = 0;
  let testFailed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  [PASS] ${message}`);
      testPassed++;
    } else {
      console.error(`  [FAIL] ${message}`);
      testFailed++;
    }
  }

  try {
    // 1. Fetch Users
    const user1 = await User.findOne({ email: 'yash@gmail.com' });
    const user2 = await User.findOne({ email: 'sanket@yopmail.com' });
    const superAdmin = await User.findOne({ email: 'yashranpura3@gmail.com' });

    assert(user1, `Found Vendor 1: ${user1?.email} (ID: ${user1?._id}, Role: ${user1?.role})`);
    assert(user2, `Found Vendor 2: ${user2?.email} (ID: ${user2?._id}, Role: ${user2?.role})`);
    assert(superAdmin, `Found Super Admin: ${superAdmin?.email} (ID: ${superAdmin?._id}, Role: ${superAdmin?.role})`);

    const jwt = require('jsonwebtoken');
    const token1 = generateToken(user1._id, user1.role);
    const token2 = generateToken(user2._id, user2.role);
    const superToken = generateToken(superAdmin._id, superAdmin.role);

    const decoded1 = jwt.decode(token1);
    const decoded2 = jwt.decode(token2);
    const decodedSuper = jwt.decode(superToken);
    assert(decoded1?.userId === user1._id && decoded1?.role === user1.role, `JWT for Vendor 1 contains userId=${decoded1?.userId}, role=${decoded1?.role}`);
    assert(decoded2?.userId === user2._id && decoded2?.role === user2.role, `JWT for Vendor 2 (sanket@yopmail.com) contains userId=${decoded2?.userId}, role=${decoded2?.role}`);
    assert(decodedSuper?.userId === superAdmin._id && decodedSuper?.role === 'super_admin', `JWT for Super Admin contains userId=${decodedSuper?.userId}, role=${decodedSuper?.role}`);

    // Test Logout cookie clearing and token blacklisting
    const tempToken = generateToken(user2._id, user2.role);
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `token=${tempToken}` },
    });
    const setCookieHeader = logoutRes.headers.get('set-cookie') || '';
    assert(logoutRes.status === 200 && setCookieHeader.includes('token=;'), `POST /api/auth/logout clears cookie cleanly`);
    const afterLogoutRes = await fetch(`${baseUrl}/api/incomes`, {
      headers: { Cookie: `token=${tempToken}` },
    });
    assert(afterLogoutRes.status === 401, `Revoked/logged-out token is rejected with 401 Authentication required`);

    const headers1 = { 'Authorization': `Bearer ${token1}`, 'Content-Type': 'application/json' };
    const headers2 = { 'Authorization': `Bearer ${token2}`, 'Content-Type': 'application/json' };
    const superHeaders = { 'Authorization': `Bearer ${superToken}`, 'Content-Type': 'application/json' };

    console.log('\n--- TEST GROUP 1: VENDOR 1 CREATES DATA ---');

    // Vendor 1 creates Income
    const incRes1 = await fetch(`${baseUrl}/api/incomes`, {
      method: 'POST',
      headers: headers1,
      body: JSON.stringify({
        title: 'Vendor 1 Sales Isolation Test',
        amount: 1500,
        category: 'Sales',
        date: '2026-11-25',
        paymentMode: 'Cash',
      }),
    });
    const incData1 = await incRes1.json();
    assert(incRes1.status === 201 && incData1.data?.userId === user1._id, `Vendor 1 created Income (ID: ${incData1.data?._id}, userId automatically set to ${incData1.data?.userId})`);
    const vendor1IncomeId = incData1.data?._id;

    // Vendor 1 creates Expense
    const expRes1 = await fetch(`${baseUrl}/api/expenses`, {
      method: 'POST',
      headers: headers1,
      body: JSON.stringify({
        title: 'Vendor 1 Supplies Isolation Test',
        amount: 400,
        category: 'Supplies',
        date: '2026-11-25',
        paymentMode: 'Cash',
      }),
    });
    const expData1 = await expRes1.json();
    assert(expRes1.status === 201 && expData1.data?.userId === user1._id, `Vendor 1 created Expense (ID: ${expData1.data?._id}, userId: ${expData1.data?.userId})`);
    const vendor1ExpenseId = expData1.data?._id;

    // Vendor 1 creates Petrol
    const petRes1 = await fetch(`${baseUrl}/api/petrol`, {
      method: 'POST',
      headers: headers1,
      body: JSON.stringify({
        amount: 250,
        litres: 2.5,
        ratePerLitre: 100,
        odometer: 12500,
        date: '2026-11-25',
        notes: 'Vendor 1 Petrol Isolation Test',
      }),
    });
    const petData1 = await petRes1.json();
    assert(petRes1.status === 201 && petData1.data?.userId === user1._id, `Vendor 1 created Petrol (ID: ${petData1.data?._id}, userId: ${petData1.data?.userId})`);
    const vendor1PetrolId = petData1.data?._id;

    // Vendor 1 creates Savings
    const savRes1 = await fetch(`${baseUrl}/api/savings`, {
      method: 'POST',
      headers: headers1,
      body: JSON.stringify({
        amount: 300,
        category: 'Mutual Fund',
        date: '2026-11-25',
        notes: 'Vendor 1 Savings Isolation Test',
      }),
    });
    const savData1 = await savRes1.json();
    assert(savRes1.status === 201 && savData1.data?.userId === user1._id, `Vendor 1 created Savings (ID: ${savData1.data?._id}, userId: ${savData1.data?.userId})`);
    const vendor1SavingsId = savData1.data?._id;

    console.log('\n--- TEST GROUP 2: VENDOR 2 QUERIES LISTS (VERIFY ZERO LEAKAGE) ---');

    // Vendor 2 GET Incomes
    const v2IncomesRes = await fetch(`${baseUrl}/api/incomes`, { headers: headers2 });
    const v2Incomes = await v2IncomesRes.json();
    const hasV1Inc = (v2Incomes.data || []).some((i) => i._id === vendor1IncomeId);
    assert(!hasV1Inc, `Vendor 2 GET /api/incomes DOES NOT contain Vendor 1 income (Total records visible: ${v2Incomes.data?.length || 0})`);

    // Vendor 2 GET Expenses
    const v2ExpensesRes = await fetch(`${baseUrl}/api/expenses`, { headers: headers2 });
    const v2Expenses = await v2ExpensesRes.json();
    const hasV1Exp = (v2Expenses.data || []).some((e) => e._id === vendor1ExpenseId);
    assert(!hasV1Exp, `Vendor 2 GET /api/expenses DOES NOT contain Vendor 1 expense (Total records visible: ${v2Expenses.data?.length || 0})`);

    // Vendor 2 GET Petrol
    const v2PetrolRes = await fetch(`${baseUrl}/api/petrol`, { headers: headers2 });
    const v2Petrol = await v2PetrolRes.json();
    const hasV1Pet = (v2Petrol.data || []).some((p) => p._id === vendor1PetrolId);
    assert(!hasV1Pet, `Vendor 2 GET /api/petrol DOES NOT contain Vendor 1 petrol (Total records visible: ${v2Petrol.data?.length || 0})`);

    // Vendor 2 GET Savings
    const v2SavingsRes = await fetch(`${baseUrl}/api/savings`, { headers: headers2 });
    const v2Savings = await v2SavingsRes.json();
    const hasV1Sav = (v2Savings.data || []).some((s) => s._id === vendor1SavingsId);
    assert(!hasV1Sav, `Vendor 2 GET /api/savings DOES NOT contain Vendor 1 savings (Total records visible: ${v2Savings.data?.length || 0})`);

    // Vendor 2 GET Day by Day
    const v2DbdRes = await fetch(`${baseUrl}/api/day-by-day?month=11&year=2026`, { headers: headers2 });
    const v2Dbd = await v2DbdRes.json();
    assert(v2Dbd.totalIncome === 0 && v2Dbd.totalExpenses === 0 && v2Dbd.totalSavings === 0, `Vendor 2 GET /api/day-by-day net balance is isolated (Income: ${v2Dbd.totalIncome}, Expense: ${v2Dbd.totalExpenses}, Savings: ${v2Dbd.totalSavings})`);

    console.log('\n--- TEST GROUP 3: DIRECT OBJECT ID MANIPULATION (PREVENT ACCESS/MUTATION) ---');

    // Vendor 2 attempts GET Vendor 1 Income
    const getV1Inc = await fetch(`${baseUrl}/api/incomes/${vendor1IncomeId}`, { headers: headers2 });
    assert(getV1Inc.status === 404, `Vendor 2 GET /api/incomes/${vendor1IncomeId} returns 404 Not Found`);

    // Vendor 2 attempts PATCH Vendor 1 Income
    const patchV1Inc = await fetch(`${baseUrl}/api/incomes/${vendor1IncomeId}`, {
      method: 'PATCH',
      headers: headers2,
      body: JSON.stringify({ amount: 999999 }),
    });
    assert(patchV1Inc.status === 404, `Vendor 2 PATCH /api/incomes/${vendor1IncomeId} returns 404 Not Found`);

    // Vendor 2 attempts DELETE Vendor 1 Income
    const delV1Inc = await fetch(`${baseUrl}/api/incomes/${vendor1IncomeId}`, {
      method: 'DELETE',
      headers: headers2,
    });
    assert(delV1Inc.status === 404, `Vendor 2 DELETE /api/incomes/${vendor1IncomeId} returns 404 Not Found`);

    // Vendor 2 attempts GET Vendor 1 Expense
    const getV1Exp = await fetch(`${baseUrl}/api/expenses/${vendor1ExpenseId}`, { headers: headers2 });
    assert(getV1Exp.status === 404, `Vendor 2 GET /api/expenses/${vendor1ExpenseId} returns 404 Not Found`);

    // Vendor 2 attempts PATCH Vendor 1 Expense
    const patchV1Exp = await fetch(`${baseUrl}/api/expenses/${vendor1ExpenseId}`, {
      method: 'PATCH',
      headers: headers2,
      body: JSON.stringify({ amount: 999999 }),
    });
    assert(patchV1Exp.status === 404, `Vendor 2 PATCH /api/expenses/${vendor1ExpenseId} returns 404 Not Found`);

    // Vendor 2 attempts DELETE Vendor 1 Expense
    const delV1Exp = await fetch(`${baseUrl}/api/expenses/${vendor1ExpenseId}`, {
      method: 'DELETE',
      headers: headers2,
    });
    assert(delV1Exp.status === 404, `Vendor 2 DELETE /api/expenses/${vendor1ExpenseId} returns 404 Not Found`);

    // Vendor 2 attempts GET Vendor 1 Petrol
    const getV1Pet = await fetch(`${baseUrl}/api/petrol/${vendor1PetrolId}`, { headers: headers2 });
    assert(getV1Pet.status === 404, `Vendor 2 GET /api/petrol/${vendor1PetrolId} returns 404 Not Found`);

    // Vendor 2 attempts PATCH Vendor 1 Petrol
    const patchV1Pet = await fetch(`${baseUrl}/api/petrol/${vendor1PetrolId}`, {
      method: 'PATCH',
      headers: headers2,
      body: JSON.stringify({ amount: 999999 }),
    });
    assert(patchV1Pet.status === 404, `Vendor 2 PATCH /api/petrol/${vendor1PetrolId} returns 404 Not Found`);

    // Vendor 2 attempts DELETE Vendor 1 Petrol
    const delV1Pet = await fetch(`${baseUrl}/api/petrol/${vendor1PetrolId}`, {
      method: 'DELETE',
      headers: headers2,
    });
    assert(delV1Pet.status === 404, `Vendor 2 DELETE /api/petrol/${vendor1PetrolId} returns 404 Not Found`);

    // Vendor 2 attempts GET Vendor 1 Savings
    const getV1Sav = await fetch(`${baseUrl}/api/savings/${vendor1SavingsId}`, { headers: headers2 });
    assert(getV1Sav.status === 404, `Vendor 2 GET /api/savings/${vendor1SavingsId} returns 404 Not Found`);

    // Vendor 2 attempts PATCH Vendor 1 Savings
    const patchV1Sav = await fetch(`${baseUrl}/api/savings/${vendor1SavingsId}`, {
      method: 'PATCH',
      headers: headers2,
      body: JSON.stringify({ amount: 999999 }),
    });
    assert(patchV1Sav.status === 404, `Vendor 2 PATCH /api/savings/${vendor1SavingsId} returns 404 Not Found`);

    // Vendor 2 attempts DELETE Vendor 1 Savings
    const delV1Sav = await fetch(`${baseUrl}/api/savings/${vendor1SavingsId}`, {
      method: 'DELETE',
      headers: headers2,
    });
    assert(delV1Sav.status === 404, `Vendor 2 DELETE /api/savings/${vendor1SavingsId} returns 404 Not Found`);

    console.log('\n--- TEST GROUP 4: VENDOR 2 CREATES DATA & CROSS-VERIFICATION ---');

    // Vendor 2 creates own Income
    const incRes2 = await fetch(`${baseUrl}/api/incomes`, {
      method: 'POST',
      headers: headers2,
      body: JSON.stringify({
        title: 'Vendor 2 Independent Sales',
        amount: 888,
        category: 'Services',
        date: '2026-11-25',
        paymentMode: 'UPI',
      }),
    });
    const incData2 = await incRes2.json();
    assert(incRes2.status === 201 && incData2.data?.userId === user2._id, `Vendor 2 created Income (ID: ${incData2.data?._id}, userId: ${incData2.data?.userId})`);
    const vendor2IncomeId = incData2.data?._id;

    // Vendor 2 checks incomes: sees only 888
    const v2Check = await fetch(`${baseUrl}/api/incomes`, { headers: headers2 });
    const v2CheckJson = await v2Check.json();
    const v2HasOnlyOwn = v2CheckJson.data?.every((i) => i.userId === user2._id);
    assert(v2HasOnlyOwn && v2CheckJson.data?.length === 1, `Vendor 2 sees ONLY their own income (Count: ${v2CheckJson.data?.length})`);

    // Vendor 1 checks incomes: does NOT see 888
    const v1Check = await fetch(`${baseUrl}/api/incomes`, { headers: headers1 });
    const v1CheckJson = await v1Check.json();
    const v1HasV2 = (v1CheckJson.data || []).some((i) => i._id === vendor2IncomeId);
    assert(!v1HasV2, `Vendor 1 DOES NOT see Vendor 2's income`);

    console.log('\n--- TEST GROUP 5: SUPER ADMIN ACCESS VERIFICATION ---');

    // Super Admin gets all users
    const saUsersRes = await fetch(`${baseUrl}/api/admin/users`, { headers: superHeaders });
    const saUsersJson = await saUsersRes.json();
    assert(saUsersRes.status === 200 && saUsersJson.data?.length >= 3, `Super Admin GET /api/admin/users returned ${saUsersJson.data?.length} users with full status`);

    // Regular vendor attempts to access Super Admin users endpoint
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/users`, { headers: headers1 });
    assert(forbiddenRes.status === 401 || forbiddenRes.status === 403, `Vendor 1 GET /api/admin/users is correctly rejected with ${forbiddenRes.status}`);

    // Vendor 2 (sanket@yopmail.com, ID 6) vs Super Admin / Vendor B (yashranpura3@gmail.com, ID 3)
    // Verify Super Admin (ID 3) ALSO only sees their own vendor records on /api/incomes (strict vendor isolation)
    const saIncomesRes = await fetch(`${baseUrl}/api/incomes?item_per_page=100`, { headers: superHeaders });
    const saIncomesJson = await saIncomesRes.json();
    const saSeesV1 = (saIncomesJson.data || []).some(i => i._id === vendor1IncomeId);
    const saSeesV2 = (saIncomesJson.data || []).some(i => i._id === vendor2IncomeId);
    assert(!saSeesV1 && !saSeesV2, `Vendor B (yashranpura3@gmail.com, ID 3) on /api/incomes CANNOT see Vendor 1 or Vendor 2 (sanket@yopmail.com) incomes`);

    console.log('\n--- CLEANUP TEST ARTIFACTS ---');
    await Income.deleteMany({ _id: { $in: [vendor1IncomeId, vendor2IncomeId] } });
    await Expense.deleteMany({ _id: vendor1ExpenseId });
    await Expense.deleteMany({ petrolId: vendor1PetrolId });
    await Petrol.deleteMany({ _id: vendor1PetrolId });
    await Savings.deleteMany({ _id: vendor1SavingsId });
    console.log('Test records safely removed from MongoDB.');

  } catch (err) {
    console.error('Test execution error:', err);
    testFailed++;
  } finally {
    server.close();
    await mongoose.disconnect();
  }

  console.log(`\n=== TEST RESULTS: ${testPassed} PASSED, ${testFailed} FAILED ===`);
  if (testFailed > 0) {
    process.exit(1);
  }
}

runTests();
