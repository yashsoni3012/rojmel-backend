const Category = require('../models/Category');
const { formatDate, formatDatesRecursively, parseDate } = require('./dateHelper');

/**
 * Resolves category whether frontend sends numeric ID, string ID, name, or object
 */
const resolveCategory = async (catInput, defaultType = 'income', userId = null, options = {}) => {
  if (catInput === undefined || catInput === null || catInput === '') return null;

  // If object like { _id: 1 } or { id: 1 } or { name: 'Food' }
  if (typeof catInput === 'object') {
    if (catInput._id !== undefined) catInput = catInput._id;
    else if (catInput.id !== undefined) catInput = catInput.id;
    else if (catInput.name) catInput = catInput.name;
  }

  // Try as numeric ID (scoped to user's own categories or global defaults)
  const numId = Number(catInput);
  if (!isNaN(numId) && String(catInput).trim() !== '') {
    const idQuery = userId !== null && userId !== undefined
      ? { _id: numId, $or: [{ userId }, { isDefault: true }, { userId: null }] }
      : { _id: numId, $or: [{ isDefault: true }, { userId: null }] };
    const existing = await Category.findOne(idQuery);
    if (existing) {
      if (options.requireActive && existing.isActive === false) {
        const err = new Error(`Category '${existing.name}' is currently inactive`);
        err.statusCode = 400;
        throw err;
      }
      return existing._id;
    }
  }

  // Try as category name
  if (typeof catInput === 'string' && catInput.trim()) {
    const trimmed = catInput.trim();
    // Case-insensitive search
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}$`, 'i');

    const userScope = userId !== null && userId !== undefined
      ? { $or: [{ userId }, { isDefault: true }, { userId: null }] }
      : { $or: [{ isDefault: true }, { userId: null }] };

    let existing = await Category.findOne({ name: regex, type: defaultType, ...userScope });
    if (existing) {
      if (options.requireActive && existing.isActive === false) {
        const err = new Error(`Category '${existing.name}' is currently inactive`);
        err.statusCode = 400;
        throw err;
      }
      return existing._id;
    }

    existing = await Category.findOne({ name: regex, ...userScope });
    if (existing) {
      if (options.requireActive && existing.isActive === false) {
        const err = new Error(`Category '${existing.name}' is currently inactive`);
        err.statusCode = 400;
        throw err;
      }
      return existing._id;
    }

    // Auto-create category scoped to this user if it doesn't exist yet
    const newCat = await Category.create({
      name: trimmed,
      type: defaultType,
      userId: userId !== null && userId !== undefined ? userId : null,
      isDefault: false,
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
