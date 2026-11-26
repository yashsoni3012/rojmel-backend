const rateLimit = require('express-rate-limit');

/**
 * Normalizes email addresses to prevent case/whitespace bypasses.
 */
const normalizeEmail = (email) => {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
};

/**
 * Extracts client IP using Express's configured `trust proxy` setting.
 * Never blindly trusts arbitrary X-Forwarded-For headers.
 */
const getClientIp = (req) => {
  return req.ip || req.socket?.remoteAddress || 'unknown';
};

/**
 * Store factory compatible with Redis-backed shared stores when REDIS_URL is configured.
 * Uses MemoryStore in single-instance / dev / test environments.
 */
const createRateLimitStore = (prefix) => {
  if (process.env.REDIS_URL && process.env.NODE_ENV === 'production') {
    // Hook point for rate-limit-redis when a Redis client is provisioned:
    // const RedisStore = require('rate-limit-redis');
    // return new RedisStore({ sendCommand: (...args) => redisClient.sendCommand(args), prefix });
    console.warn(`[RateLimit:${prefix}] REDIS_URL detected; configure Redis client adapter for multi-instance sync.`);
  } else if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL) {
    console.warn(`[RateLimit:${prefix}] Running with single-instance MemoryStore in production. Set REDIS_URL for distributed multi-instance deployments.`);
  }
  return undefined; // Uses express-rate-limit built-in MemoryStore
};

/**
 * Builds a consistent 429 JSON handler with dynamic Retry-After header and body field.
 */
const createRateLimitHandler = (message) => (req, res, _next, options) => {
  const resetTime = req.rateLimit?.resetTime;
  const retryAfterSeconds = resetTime
    ? Math.max(1, Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000))
    : Math.ceil(options.windowMs / 1000);

  res.setHeader('Retry-After', String(retryAfterSeconds));

  return res.status(429).json({
    success: false,
    message,
    code: 'RATE_LIMIT_EXCEEDED',
    retryAfter: retryAfterSeconds,
  });
};

// Common validation options: we use req.ip (respecting Express trust proxy) cleanly
const commonValidation = {
  xForwardedForHeader: false,
  keyGeneratorIpFallback: false,
};

// 1A. Login: Max 5 failed login attempts per normalized email in 15 minutes
const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  store: createRateLimitStore('rl:login-email:'),
  skip: (req) => !normalizeEmail(req.body?.email),
  keyGenerator: (req) => `login-email:${normalizeEmail(req.body?.email)}`,
  handler: createRateLimitHandler('Too many login attempts. Please try again later.'),
  validate: commonValidation,
});

// 1B. Login: Max 20 login requests per IP in 15 minutes (independent of email limiter)
const loginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:login-ip:'),
  keyGenerator: (req) => `login-ip:${getClientIp(req)}`,
  handler: createRateLimitHandler('Too many login attempts from this IP. Please try again later.'),
  validate: commonValidation,
});

/**
 * Resets the failed-login counter for a normalized email upon successful login.
 */
const resetLoginEmailLimit = async (email) => {
  const normalized = normalizeEmail(email);
  if (!normalized) return;
  try {
    if (typeof loginEmailLimiter.resetKey === 'function') {
      await loginEmailLimiter.resetKey(`login-email:${normalized}`);
    }
  } catch {
    // Non-fatal if store reset fails
  }
};

// 2A. Registration: Max 5 registration requests per IP per hour
const registerIpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:register-ip:'),
  keyGenerator: (req) => `register-ip:${getClientIp(req)}`,
  handler: createRateLimitHandler('Too many registration attempts. Please try again later.'),
  validate: commonValidation,
});

// 2B. Registration: Max 3 registration attempts per normalized email per hour
const registerEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:register-email:'),
  skip: (req) => !normalizeEmail(req.body?.email || req.body?.emailAddress),
  keyGenerator: (req) => `register-email:${normalizeEmail(req.body?.email || req.body?.emailAddress)}`,
  handler: createRateLimitHandler('Too many registration attempts. Please try again later.'),
  validate: commonValidation,
});

// 3A. Forgot Password: Max 10 requests per IP per hour
const forgotPasswordIpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:forgot-ip:'),
  keyGenerator: (req) => `forgot-ip:${getClientIp(req)}`,
  handler: createRateLimitHandler('Too many password reset requests. Please try again later.'),
  validate: commonValidation,
});

// 3B. Forgot Password: Max 3 requests per normalized email per hour
const forgotPasswordEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:forgot-email:'),
  skip: (req) => !normalizeEmail(req.body?.email),
  keyGenerator: (req) => `forgot-email:${normalizeEmail(req.body?.email)}`,
  handler: createRateLimitHandler('Too many password reset requests. Please try again later.'),
  validate: commonValidation,
});

// 4A. Reset Password: Max 5 attempts per reset token + IP within 15 minutes
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:reset-token:'),
  keyGenerator: (req) => `reset:${getClientIp(req)}:${String(req.params?.token || '').trim()}`,
  handler: createRateLimitHandler('Too many password reset attempts. Please try again later.'),
  validate: commonValidation,
});

// 4B. Reset Password: Max 15 attempts per IP within 15 minutes
const resetPasswordIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('rl:reset-ip:'),
  keyGenerator: (req) => `reset-ip:${getClientIp(req)}`,
  handler: createRateLimitHandler('Too many password reset attempts. Please try again later.'),
  validate: commonValidation,
});

module.exports = {
  loginIpLimiter,
  loginEmailLimiter,
  resetLoginEmailLimit,
  registerIpLimiter,
  registerEmailLimiter,
  forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter,
  resetPasswordLimiter,
  resetPasswordIpLimiter,
};
