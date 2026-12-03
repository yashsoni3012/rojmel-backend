const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Subscription = require('../models/Subscription');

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

const sanitizeToken = (val) => {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
};

/**
 * Extracts JWT token from cookies, headers, or query
 */
const extractToken = (req) => {
  let token = null;

  // 1. From cookieParser (req.cookies.token)
  if (req.cookies && req.cookies.token) {
    token = sanitizeToken(req.cookies.token);
  }

  // 2. From raw Cookie header fallback
  if (!token && req.headers && req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)token=([^;]+)/);
    if (match) {
      token = sanitizeToken(decodeURIComponent(match[1]));
    }
  }

  // 3. From Authorization header (Bearer <token> or raw <token>)
  if (!token && req.headers && req.headers.authorization) {
    const authHeader = req.headers.authorization.trim();
    if (authHeader.startsWith('Bearer ')) {
      token = sanitizeToken(authHeader.substring(7));
    } else if (!authHeader.includes(' ')) {
      token = sanitizeToken(authHeader);
    }
  }

  // 4. From custom headers
  if (!token && req.headers) {
    token = sanitizeToken(req.headers['x-auth-token'] || req.headers['token'] || null);
  }

  return token;
};

/**
 * Extracts Super Admin JWT token:
 * Prioritizes dedicated `adminToken` cookie and explicit `Authorization: Bearer` header
 * so cross-origin sessions without 3rd-party cookies still authenticate reliably,
 * then falls back to `token` cookie.
 */
const extractAdminToken = (req) => {
  let token = null;

  if (req.cookies && req.cookies.adminToken) {
    token = sanitizeToken(req.cookies.adminToken);
  }

  if (!token && req.headers && req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)adminToken=([^;]+)/);
    if (match) {
      token = sanitizeToken(decodeURIComponent(match[1]));
    }
  }

  if (!token && req.headers && req.headers.authorization) {
    const authHeader = req.headers.authorization.trim();
    if (authHeader.startsWith('Bearer ')) {
      token = sanitizeToken(authHeader.substring(7));
    } else if (!authHeader.includes(' ')) {
      token = sanitizeToken(authHeader);
    }
  }

  if (!token && req.headers) {
    token = sanitizeToken(req.headers['x-auth-token'] || req.headers['token'] || null);
  }

  if (!token) {
    return extractToken(req);
  }

  return token;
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

    const userIdFromToken = decoded.userId !== undefined ? decoded.userId : decoded.id;
    req.user = await User.findById(userIdFromToken).select('-password');
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    if (req.user.isActive === false) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_INACTIVE',
        message: 'Your account has been deactivated by Super Admin. Please contact support.',
      });
    }

    req.user.userId = req.user._id;
    req.userId = req.user._id;
    req.token = token;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }
};

/**
 * High-Security middleware: Only accessible when user is authenticated AND has 'super_admin' (or 'admin') role.
 * Otherwise returns 401 "Authentication required".
 */
const requireSuperAdmin = async (req, res, next) => {
  const token = extractAdminToken(req);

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

    const userIdFromToken = decoded.userId !== undefined ? decoded.userId : decoded.id;
    const user = await User.findById(userIdFromToken).select('-password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const role = String(user.role || '').toLowerCase().trim();
    if (role !== 'super_admin') {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    req.user = user;
    req.user.userId = user._id;
    req.userId = user._id;
    req.token = token;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }
};

/**
 * Feature-access guard: Allows login, profile, subscription purchase/history, and logout even after expiry,
 * while blocking feature usage until an active subscription is present.
 */
const requireActiveSubscription = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const role = String(req.user.role || '').toLowerCase().trim();
    if (role === 'super_admin') {
      return next();
    }

    const userId = req.user._id || req.user.userId;
    const now = new Date();
    const activeSub = await Subscription.findOne({
      user: userId,
      status: 'active',
      endDate: { $gte: now },
    })
      .select('_id endDate')
      .lean();

    if (!activeSub) {
      await Subscription.updateMany(
        { user: userId, status: 'active', endDate: { $lt: now } },
        { status: 'expired', paymentStatus: 'pending' }
      ).catch(() => {});

      return res.status(403).json({
        success: false,
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'Please purchase a plan first to access this feature.',
      });
    }

    req.activeSubscription = activeSub;
    return next();
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to verify subscription access',
      error: error.message,
    });
  }
};

/**
 * Shared auth middleware for routes usable by both Vendor (`token`) and Super Admin (`adminToken`).
 */
const protectCategoryRoute = async (req, res, next) => {
  const preferAdmin =
    String(req.headers?.['x-admin-context'] || '').toLowerCase() === 'super_admin';
  const token = preferAdmin
    ? extractAdminToken(req) || extractToken(req)
    : extractToken(req) || extractAdminToken(req);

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
    const userIdFromToken = decoded.userId !== undefined ? decoded.userId : decoded.id;
    const user = await User.findById(userIdFromToken).select('-password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_INACTIVE',
        message: 'Your account has been deactivated by Super Admin. Please contact support.',
      });
    }

    req.user = user;
    req.user.userId = user._id;
    req.userId = user._id;
    req.token = token;
    req.isSuperAdmin = String(user.role || '').toLowerCase().trim() === 'super_admin';
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required',
    });
  }
};

module.exports = {
  protect,
  protectCategoryRoute,
  requireSuperAdmin,
  requireActiveSubscription,
  blacklistToken,
  isTokenBlacklisted,
  extractToken,
  extractAdminToken,
};
