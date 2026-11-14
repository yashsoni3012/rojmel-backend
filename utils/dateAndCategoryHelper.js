const Category = require('../models/Category');
const { formatDate, formatDatesRecursively, parseDate } = require('./dateHelper');

/**
 * Resolves category whether frontend sends numeric ID, string ID, name, or object
 */
const resolveCategory = async (catInput, defaultType = 'income') => {
  if (catInput === undefined || catInput === null || catInput === '') return null;

  // If object like { _id: 1 } or { id: 1 } or { name: 'Food' }
  if (typeof catInput === 'object') {
    if (catInput._id !== undefined) catInput = catInput._id;
    else if (catInput.id !== undefined) catInput = catInput.id;
    else if (catInput.name) catInput = catInput.name;
  }

  // Try as numeric ID
  const numId = Number(catInput);
  if (!isNaN(numId) && String(catInput).trim() !== '') {
    const existing = await Category.findById(numId);
    if (existing) return existing._id;
  }

  // Try as category name
  if (typeof catInput === 'string' && catInput.trim()) {
    const trimmed = catInput.trim();
    // Case-insensitive search
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}$`, 'i');

    let existing = await Category.findOne({ name: regex, type: defaultType });
    if (existing) return existing._id;

    existing = await Category.findOne({ name: regex });
    if (existing) return existing._id;

    // Auto-create category if sent from frontend and doesn't exist yet
    const newCat = await Category.create({
      name: trimmed,
      type: defaultType,
    });
    return newCat._id;
  }

  return null;
};

module.exports = {
  formatDate,
  formatDatesRecursively,
  parseDate,
  resolveCategory,
};
