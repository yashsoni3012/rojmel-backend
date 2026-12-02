const mongoose = require('mongoose');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');

/**
 * Safely encodes unencoded special characters (such as '@' in passwords)
 * in a MongoDB connection string so Mongoose/MongoDB driver never throws
 * "Invalid connection string".
 */
const sanitizeMongoUri = (rawUri) => {
  const uri = String(rawUri || '').trim();
  const schemeMatch = uri.match(/^(mongodb(?:\+srv)?:\/\/)(.+)$/i);
  if (!schemeMatch) return uri;

  const scheme = schemeMatch[1];
  const rest = schemeMatch[2];

  const firstSlash = rest.indexOf('/');
  const firstQuery = rest.indexOf('?');
  const boundary =
    firstSlash !== -1 && firstQuery !== -1
      ? Math.min(firstSlash, firstQuery)
      : firstSlash !== -1
      ? firstSlash
      : firstQuery;

  const authority = boundary !== -1 ? rest.slice(0, boundary) : rest;
  const pathAndQuery = boundary !== -1 ? rest.slice(boundary) : '';

  const atIndex = authority.lastIndexOf('@');
  if (atIndex === -1) return uri;

  const credentials = authority.slice(0, atIndex);
  const host = authority.slice(atIndex + 1);

  const colonIndex = credentials.indexOf(':');
  if (colonIndex === -1) return uri;

  const rawUser = credentials.slice(0, colonIndex);
  const rawPass = credentials.slice(colonIndex + 1);

  const safeEncode = (val) => {
    try {
      return encodeURIComponent(decodeURIComponent(val));
    } catch {
      return encodeURIComponent(val);
    }
  };

  return `${scheme}${safeEncode(rawUser)}:${safeEncode(rawPass)}@${host}${pathAndQuery}`;
};

const connectDB = async () => {
  try {
    const rawUri = process.env.MONGO_URI || 'mongodb://localhost:27017/rojmel';
    const mongoUri = sanitizeMongoUri(rawUri);
    const conn = await mongoose.connect(mongoUri);
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    await SubscriptionPlan.seedDefaultPlans();
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
module.exports.sanitizeMongoUri = sanitizeMongoUri;
