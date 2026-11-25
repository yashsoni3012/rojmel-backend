const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/rojmel';

async function migrate() {
  console.log('Connecting to MongoDB:', MONGO_URI);
  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB successfully.');

  const db = mongoose.connection.db;

  const report = {
    categoriesUpdated: 0,
    categoriesIndexDropped: false,
    petrolsUpdated: 0,
    incomesUpdated: 0,
    expensesUpdated: 0,
    savingsUpdated: 0,
    subscriptionsUpdated: 0,
  };

  // 1. Fix Categories
  try {
    const catIndexes = await db.collection('categories').indexes();
    const oldUniqueIndex = catIndexes.find(idx => idx.name === 'name_1_type_1');
    if (oldUniqueIndex) {
      console.log('Dropping legacy category unique index: name_1_type_1');
      await db.collection('categories').dropIndex('name_1_type_1');
      report.categoriesIndexDropped = true;
    }
  } catch (err) {
    console.log('Category index check note:', err.message);
  }

  // Mark all existing categories as default so every vendor can use them
  const catResult = await db.collection('categories').updateMany(
    { $or: [{ isDefault: { $exists: false } }, { userId: { $exists: false } }] },
    { $set: { isDefault: true, userId: null } }
  );
  report.categoriesUpdated = catResult.modifiedCount;
  console.log(`Updated ${catResult.modifiedCount} categories as default.`);

  // 2. Subscriptions: Ensure userId is set from user field
  const subsWithoutUserId = await db.collection('subscriptions').find({
    $or: [{ userId: { $exists: false } }, { userId: null }]
  }).toArray();

  for (const sub of subsWithoutUserId) {
    if (sub.user) {
      await db.collection('subscriptions').updateOne(
        { _id: sub._id },
        { $set: { userId: sub.user } }
      );
      report.subscriptionsUpdated++;
    }
  }
  console.log(`Updated ${report.subscriptionsUpdated} subscriptions with userId.`);

  // 3. Petrols: Assign existing petrol records without userId to User 1 (yash@gmail.com)
  const user1 = await db.collection('users').findOne({ email: 'yash@gmail.com' });
  const user1Id = user1 ? user1._id : 1;

  const petrolsWithoutUser = await db.collection('petrols').find({
    $or: [{ userId: { $exists: false } }, { userId: null }]
  }).toArray();

  for (const p of petrolsWithoutUser) {
    await db.collection('petrols').updateOne(
      { _id: p._id },
      { $set: { userId: user1Id } }
    );
    report.petrolsUpdated++;

    // If petrol has an expenseId, assign that expense to user1Id as well
    if (p.expenseId) {
      await db.collection('expenses').updateOne(
        { _id: p.expenseId },
        { $set: { userId: user1Id, petrolId: p._id } }
      );
    }
  }
  console.log(`Updated ${report.petrolsUpdated} petrol records with userId=${user1Id}.`);

  // 4. Incomes: Assign any unassigned incomes
  const superAdmin = await db.collection('users').findOne({ email: 'yashranpura3@gmail.com' });
  const superAdminId = superAdmin ? superAdmin._id : 3;

  const incomesWithoutUser = await db.collection('incomes').find({
    $or: [{ userId: { $exists: false } }, { userId: null }]
  }).toArray();

  for (const inc of incomesWithoutUser) {
    // Default unassigned test income to Super Admin / primary account
    await db.collection('incomes').updateOne(
      { _id: inc._id },
      { $set: { userId: superAdminId } }
    );
    report.incomesUpdated++;
  }
  console.log(`Updated ${report.incomesUpdated} income records with userId=${superAdminId}.`);

  // 5. Expenses: Assign any remaining unassigned expenses
  const expensesWithoutUser = await db.collection('expenses').find({
    $or: [{ userId: { $exists: false } }, { userId: null }]
  }).toArray();

  for (const exp of expensesWithoutUser) {
    await db.collection('expenses').updateOne(
      { _id: exp._id },
      { $set: { userId: user1Id } }
    );
    report.expensesUpdated++;
  }
  console.log(`Updated ${report.expensesUpdated} expense records with userId=${user1Id}.`);

  // 6. Savings: Assign any unassigned savings
  const savingsWithoutUser = await db.collection('savings').find({
    $or: [{ userId: { $exists: false } }, { userId: null }]
  }).toArray();

  for (const sav of savingsWithoutUser) {
    await db.collection('savings').updateOne(
      { _id: sav._id },
      { $set: { userId: user1Id } }
    );
    report.savingsUpdated++;
  }
  console.log(`Updated ${report.savingsUpdated} savings records.`);

  console.log('Migration finished successfully!');
  console.log('Summary Report:', JSON.stringify(report, null, 2));

  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
