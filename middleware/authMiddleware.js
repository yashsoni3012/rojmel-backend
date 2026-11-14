const jwt = require('jsonwebtoken');
const User = require('../models/User');

// In-memory set of revoked/blacklisted tokens upon logout
const blacklistedTokens = new Set();

const blacklistToken = (token) => {
  if (token && typeof token === 'string') {
    blacklistedTokens.add(token.trim());
  }
};

const isTokenBlacklisted = (token) => {
  if (!token || typeof token !== 'string') return true;
  return blacklistedTokens.has(token.trim());
};

/**
 * Extracts JWT token from cookies, headers, or query
 */
const extractToken = (req) => {
  let token = null;

  // 1. From cookieParser (req.cookies.token)
  if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  // 2. From raw Cookie header fallback
  if (!token && req.headers && req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)token=([^;]+)/);
    if (match) {
      token = decodeURIComponent(match[1]);
    }
  }

  // 3. From Authorization header (Bearer <token> or raw <token>)
  if (!token && req.headers && req.headers.authorization) {
    const authHeader = req.headers.authorization.trim();
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    } else if (!authHeader.includes(' ')) {
      token = authHeader;
    }
  }

  // 4. From custom headers
  if (!token && req.headers) {
    token = req.headers['x-auth-token'] || req.headers['token'] || null;
  }

  if (!token || token === 'null' || token === 'undefined' || token === '') {
    return null;
  }

  return token.trim();
};

const protect = async (req, res, next) => {
  const token = extractToken(req);

  // If no token or token is blacklisted (logged out)
  if (!token || isTokenBlacklisted(token)) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }

  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'your_super_secret_jwt_key'
    );

    req.user = await User.findById(decoded.id).select('-password');
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    req.token = token;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }
};

module.exports = {
  protect,
  blacklistToken,
  isTokenBlacklisted,
  extractToken,
};
