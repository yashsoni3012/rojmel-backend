const path = require('path');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Announcement = require('../models/Announcement');
const User = require('../models/User');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

async function seedTwoAnnouncements() {
  await connectDB();

  const existingCount = await Announcement.countDocuments();
  if (existingCount >= 2) {
    const existing = await Announcement.find({}).sort({ _id: -1 }).limit(5).lean();
    console.log(`Announcements already present (${existingCount}):`, JSON.stringify(existing, null, 2));
    await mongoose.disconnect();
    return;
  }

  const allUsers = await User.find({})
    .select('_id role username name ownerName email')
    .sort({ _id: 1 })
    .lean();

  const superAdmin = allUsers.find(
    (u) => String(u.role || '').trim().toLowerCase() === 'super_admin'
  );
  const targetUsers = allUsers;

  if (targetUsers.length === 0) {
    console.log('No users found to attach to announcements.');
    await mongoose.disconnect();
    return;
  }

  const toRecipient = (u) => ({
    id: u._id,
    username: u.username || u.name || u.ownerName || u.email || '',
  });

  const createdBy = superAdmin?._id || 1;
  const allRecipients = targetUsers.map(toRecipient);
  const selectedRecipients = allRecipients.slice(0, Math.min(2, allRecipients.length));

  const created = [];

  if (existingCount === 0) {
    const first = await Announcement.create({
      title: 'Welcome to Rojmel Platform Updates',
      message: 'All vendors can now sync Petrol entries directly with Expenses and download updated GST-free invoices cleanly.',
      description: 'All vendors can now sync Petrol entries directly with Expenses and download updated GST-free invoices cleanly.',
      target: 'all',
      userIds: allRecipients.map((u) => u.id),
      users: allRecipients,
      createdBy,
    });
    created.push(first);
  }

  const second = await Announcement.create({
    title: 'Monthly Subscription Reminder',
    message: 'Your business ledger summary is ready for review. Keep your active plan renewed for uninterrupted cloud backup.',
    description: 'Your business ledger summary is ready for review. Keep your active plan renewed for uninterrupted cloud backup.',
    target: 'selected',
    userIds: selectedRecipients.map((u) => u.id),
    users: selectedRecipients,
    createdBy,
  });
  created.push(second);

  console.log(`Seeded ${created.length} announcement(s):`, JSON.stringify(created, null, 2));
  await mongoose.disconnect();
}

seedTwoAnnouncements().catch(async (err) => {
  console.error('Seed error:', err.message);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});
