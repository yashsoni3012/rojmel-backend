const crypto = require('crypto');
const User = require('../models/User');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const { Coupon } = require('../models/Coupon');
const {
  resolvePlan,
  buildPlanSnapshotFields,
  extractSubscriptionPlanSnapshot,
} = require('./subscriptionController');
const generateToken = require('../utils/generateToken');
const sendEmail = require('../utils/sendEmail');
const { processProfileImage } = require('../utils/imageUploadHelper');
const { formatDate } = require('../utils/dateAndCategoryHelper');
const { blacklistToken, extractToken } = require('../middleware/authMiddleware');
const { resetLoginEmailLimit } = require('../middleware/authRateLimit.middleware');
const { getCachedEmailExists, setCachedEmailExists } = require('../config/redis');

const formatYMD = (date) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getCookieOptions = (isClearing = false) => {
  const isProduction = process.env.NODE_ENV === 'production';
  const options = {
    httpOnly: true, // Prevents client-side script from accessing token (XSS protection)
    secure: isProduction, // HTTPS only in production
    sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-site in production, 'lax' for local dev
    path: '/', // Cookie accessible across all routes
  };

  if (process.env.COOKIE_DOMAIN) {
    options.domain = process.env.COOKIE_DOMAIN;
  }

  if (isClearing) {
    options.expires = new Date(0);
    options.maxAge = 0;
  } else {
    options.maxAge = 30 * 24 * 60 * 60 * 1000; // 30 days
  }

  return options;
};

// Helper to set secure HTTP-only cookie and send response WITHOUT exposing token in body
const sendTokenResponse = (user, statusCode, res, message, extraData = {}) => {
  const token = generateToken(user._id, user.role || 'admin');

  // Clear any previous session cookie first to prevent stale token carry-over
  res.clearCookie('token', getCookieOptions(true));
  res.cookie('token', token, getCookieOptions(false));

  res.status(statusCode).json({
    success: true,
    message,
    data: {
      _id: user._id,
      userId: user._id,
      username: user.username || user.name || user.ownerName || '',
      userName: user.name || user.ownerName || user.username || '',
      ownerName: user.ownerName,
      name: user.name || user.ownerName,
      email: user.email,
      mobile: user.mobile,
      shopName: user.shopName,
      businessType: user.businessType,
      city: user.city,
      address: user.address || '',
      role: user.role,
      planId: user.planId !== undefined ? user.planId : (extraData.subscription ? extraData.subscription.planId : 1),
      currentPlan: user.currentPlan || (extraData.subscription ? extraData.subscription.planName : 'Free Plan'),
      paymentStatus: user.paymentStatus || 'completed',
      approveStatus: user.approveStatus || 'pending',
      profileImage: user.profileImage || null,
      createdAt: formatDate(user.createdAt),
      updatedAt: formatDate(user.updatedAt),
      ...extraData,
    },
  });
};

// @desc    Check if an email is already registered (Redis-cached for instant UI feedback)
// @route   GET /api/auth/check-email?email=... | POST /api/auth/check-email
// @access  Public
const checkEmailAvailability = async (req, res) => {
  try {
    const rawEmail = req.query?.email || req.body?.email || '';
    const effectiveEmail = String(rawEmail).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!effectiveEmail || !emailRegex.test(effectiveEmail)) {
      return res.status(400).json({
        success: false,
        exists: false,
        available: false,
        message: 'Please provide a valid email address',
      });
    }

    const cached = await getCachedEmailExists(effectiveEmail);
    if (cached.hit) {
      return res.status(200).json({
        success: true,
        exists: cached.exists,
        available: !cached.exists,
        source: cached.source,
        message: cached.exists
          ? 'Email ID already exists, please choose another email ID'
          : 'Email ID is available',
      });
    }

    const userExists = Boolean(await User.exists({ email: effectiveEmail }));
    await setCachedEmailExists(effectiveEmail, userExists, 300);

    return res.status(200).json({
      success: true,
      exists: userExists,
      available: !userExists,
      source: 'db',
      message: userExists
        ? 'Email ID already exists, please choose another email ID'
        : 'Email ID is available',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      exists: false,
      message: 'Failed to check email availability',
      error: error.message,
    });
  }
};

// @desc    Register a new user / shop owner & automatically allot subscription plan
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
  try {
    const {
      ownerName,
      name,
      username,
      email,
      emailAddress,
      mobile,
      mobileNumber,
      phone,
      password,
      confirmPassword,
      shopName,
      businessName,
      shop,
      businessType,
      city,
      address,
      planId,
      plan_id,
      plan,
      planCode,
      planName,
      paymentMethod,
      paymentStatus,
      autoActivate,
      couponCode,
      coupon,
      notes,
    } = req.body || {};

    const effectiveOwnerName = (ownerName || name || username || '').trim();
    const effectiveEmail = (email || emailAddress || '').trim().toLowerCase();
    const effectiveMobile = String(mobile || mobileNumber || phone || '').trim();
    const effectiveShopName = (shopName || businessName || shop || '').trim();
    const effectiveBusinessType = (businessType || '').trim();
    const effectiveCity = (city || '').trim();
    const effectiveAddress = (address || '').trim();

    // Validate required fields
    if (!effectiveOwnerName) {
      return res.status(400).json({
        success: false,
        message: 'Owner name is required',
      });
    }

    if (effectiveOwnerName.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Owner name must be at least 2 characters long',
      });
    }

    if (!effectiveEmail) {
      return res.status(400).json({
        success: false,
        message: 'Email is required',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(effectiveEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    if (!effectiveMobile) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number is required',
      });
    }

    const mobileRegex = /^[0-9]{10}$/;
    if (!mobileRegex.test(effectiveMobile)) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number must be exactly 10 digits',
      });
    }

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required',
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long',
      });
    }

    if (!confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Confirm password is required',
      });
    }

    // Check if password and confirmPassword match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and Confirm Password do not match',
      });
    }

    // Check if user with this email already exists
    const userExists = await User.findOne({ email: effectiveEmail });
    if (userExists) {
      await setCachedEmailExists(effectiveEmail, true, 300);
      return res.status(409).json({
        success: false,
        message: 'Email ID already exists, please choose another email ID',
      });
    }

    // Check if mobile number already exists
    const mobileExists = await User.findOne({ mobile: effectiveMobile });
    if (mobileExists) {
      return res.status(409).json({
        success: false,
        message: 'User already exists with this mobile number',
      });
    }

    // Resolve plan to allot
    let targetPlan = null;
    const rawPlanIdentifier = planId ?? plan_id ?? plan ?? planCode ?? planName;

    await SubscriptionPlan.seedDefaultPlans();

    if (rawPlanIdentifier !== undefined && rawPlanIdentifier !== null && String(rawPlanIdentifier).trim() !== '') {
      targetPlan = await resolvePlan(rawPlanIdentifier);
      if (targetPlan && (!targetPlan.isActive || targetPlan.isArchived)) {
        return res.status(400).json({
          success: false,
          message: 'Selected subscription plan is no longer active or available for registration.',
        });
      }
    }

    // Default to active Free Plan (3 Months) if no plan specified or not found
    if (!targetPlan) {
      targetPlan =
        (await SubscriptionPlan.findOne({ code: 'free', isActive: true, isArchived: { $ne: true } })) ||
        (await SubscriptionPlan.findOne({ isActive: true, isArchived: { $ne: true } }).sort({ _id: 1 })) ||
        (await SubscriptionPlan.findById(1));
    }

    const now = new Date();
    const isFreePlan =
      targetPlan.code === 'free' ||
      targetPlan._id === 1 ||
      Number(targetPlan.price ?? targetPlan.amount ?? 0) === 0;

    // Validate paymentStatus (pending, cancelled, completed) BEFORE creating user or activating plan
    const rawPaymentStatus = paymentStatus ?? req.body?.payment_status;
    let normalizedPaymentStatus = isFreePlan ? 'completed' : 'pending';

    if (rawPaymentStatus !== undefined && rawPaymentStatus !== null && String(rawPaymentStatus).trim() !== '') {
      const pStr = String(rawPaymentStatus).trim().toLowerCase();
      if (['completed', 'complete', 'paid', 'true', 'success'].includes(pStr)) {
        normalizedPaymentStatus = 'completed';
      } else if (['cancelled', 'canceled', 'failed', 'false'].includes(pStr)) {
        normalizedPaymentStatus = 'cancelled';
      } else if (pStr === 'pending') {
        normalizedPaymentStatus = 'pending';
      } else {
        return res.status(400).json({
          success: false,
          message: 'Invalid paymentStatus. Allowed values are: pending, cancelled, completed',
        });
      }
    } else if (autoActivate === false || autoActivate === 'false') {
      normalizedPaymentStatus = 'pending';
    }

    if (normalizedPaymentStatus !== 'completed') {
      return res.status(400).json({
        success: false,
        message: 'Payment must be completed to register user and activate subscription plan.',
        paymentStatus: normalizedPaymentStatus,
      });
    }

    // Create user with plan & paymentStatus info (only when paymentStatus === 'completed')
    const user = await User.create({
      ownerName: effectiveOwnerName,
      name: effectiveOwnerName,
      email: effectiveEmail,
      mobile: effectiveMobile,
      password,
      shopName: effectiveShopName,
      businessType: effectiveBusinessType,
      city: effectiveCity,
      address: effectiveAddress,
      role: 'admin',
      planId: targetPlan._id,
      currentPlan: targetPlan.name,
      paymentStatus: 'completed',
      approveStatus: 'pending',
    });

    await setCachedEmailExists(effectiveEmail, true, 300);

    const durationDays = Number(targetPlan.durationDays) || (isFreePlan ? 90 : 30);
    const startDate = now;
    const endDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    let finalAmount = Number(targetPlan.price !== undefined ? targetPlan.price : targetPlan.amount) || 0;
    let origAmount = finalAmount;
    let discountPct = 0;
    let discountAmt = 0;
    let appliedCouponCode = '';

    if (isFreePlan) {
      finalAmount = 0;
      origAmount = 0;
    } else if (couponCode || coupon) {
      const cCode = String(couponCode || coupon).trim().toUpperCase();
      await Coupon.seedDefaultCoupons();
      const foundCoupon = await Coupon.findOne({ code: cCode, isActive: true });
      if (foundCoupon) {
        appliedCouponCode = foundCoupon.code;
        discountPct = foundCoupon.discountPercentage || 0;
        if (foundCoupon.discountAmount && foundCoupon.discountAmount > 0) {
          discountAmt = Math.min(origAmount, foundCoupon.discountAmount);
          finalAmount = Math.max(0, origAmount - discountAmt);
        } else {
          discountAmt = Math.round((origAmount * discountPct) / 100);
          finalAmount = Math.max(0, origAmount - discountAmt);
        }
      }
    }

    const status = 'active';
    const pStatus = 'completed';
    const pMethod = isFreePlan ? 'free' : (paymentMethod ? String(paymentMethod).toLowerCase().trim() : 'online');

    // Expire older active subscriptions if any
    if (status === 'active') {
      await Subscription.updateMany(
        { user: user._id, status: 'active' },
        { status: 'expired' }
      );
    }

    const subscription = await Subscription.create({
      userId: user._id,
      user: user._id,
      ...buildPlanSnapshotFields(targetPlan),
      originalAmount: origAmount,
      discountPercentage: discountPct,
      discountAmount: discountAmt,
      amount: finalAmount,
      price: finalAmount,
      couponCode: appliedCouponCode,
      paymentMethod: pMethod,
      paymentStatus: pStatus,
      status,
      approveStatus: 'approve',
      startDate,
      endDate,
      notes: notes && typeof notes === 'string'
        ? notes.trim()
        : (isFreePlan
            ? `Automatic ${targetPlan.duration || '3 Months'} Free Plan activated on user registration`
            : `Subscription for ${targetPlan.name} plan on user registration`),
    });

    const subscriptionData = {
      subscription: {
        _id: subscription._id,
        planId: targetPlan._id,
        planName: targetPlan.name,
        code: targetPlan.code,
        price: finalAmount,
        amount: finalAmount,
        duration: targetPlan.duration,
        durationDays,
        billingCycle: targetPlan.billingCycle,
        status: subscription.status,
        paymentStatus: subscription.paymentStatus,
        paymentMethod: subscription.paymentMethod,
        startDate: formatYMD(startDate),
        endDate: formatYMD(endDate),
        remainingDays: durationDays,
      },
    };

    // Send response without exposing token in body
    return sendTokenResponse(user, 201, res, 'User registered successfully', subscriptionData);
  } catch (error) {
    if (error && error.code === 11000 && error.keyPattern?.email) {
      return res.status(409).json({
        success: false,
        message: 'Email ID already exists, please choose another email ID',
      });
    }
    res.status(500).json({
      success: false,
      message: 'Failed to register user',
      error: error.message,
    });
  }
};

// @desc    Authenticate user & get token (Login)
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Email is required',
      });
    }

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required',
      });
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check for user and include password field
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    // Verify password
    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
      });
    }

    if (user.approveStatus === 'rejected') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been rejected by Super Admin. Please contact support.',
      });
    }

    // Reset failed login attempts counter on successful authentication
    await resetLoginEmailLimit(normalizedEmail);

    // Include active subscription details in login response if present
    let extraData = {};
    try {
      const activeSub = await Subscription.findOne({
        user: user._id,
        status: 'active',
        endDate: { $gte: new Date() },
      })
        .sort({ endDate: -1 })
        .populate('plan', 'code name duration durationDays billingCycle');

      if (activeSub) {
        const snap = extractSubscriptionPlanSnapshot(activeSub);
        const remainingDays = Math.max(
          0,
          Math.ceil((new Date(activeSub.endDate) - new Date()) / (1000 * 60 * 60 * 24))
        );
        extraData = {
          subscription: {
            _id: activeSub._id,
            planId: snap.planId,
            planName: snap.planName,
            code: snap.code,
            price: Number(activeSub.price !== undefined ? activeSub.price : activeSub.amount) || 0,
            amount: Number(activeSub.amount) || 0,
            duration: snap.duration,
            durationDays: snap.durationDays,
            billingCycle: snap.billingCycle,
            features: snap.features,
            status: activeSub.status,
            paymentStatus: activeSub.paymentStatus,
            paymentMethod: activeSub.paymentMethod,
            startDate: formatYMD(activeSub.startDate),
            endDate: formatYMD(activeSub.endDate),
            remainingDays,
          },
        };
      }
    } catch (_) {}

    // Send response without exposing token in body
    return sendTokenResponse(user, 200, res, 'Login successful', extraData);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to login',
      error: error.message,
    });
  }
};

// @desc    Forgot Password - Send reset link to user's email
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body || {};

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a registered email address',
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    // Generic response to prevent email enumeration and never expose reset tokens
    const genericForgotResponse = {
      success: true,
      message: 'If an account with that email exists, a password reset link has been sent.',
    };

    if (!user) {
      return res.status(200).json(genericForgotResponse);
    }

    // Get reset token and save hashed token to database
    const resetToken = user.getResetPasswordToken();
    await user.save({ validateBeforeSave: false });

    // Create reset URL (Frontend endpoint)
    const clientBaseUrl = process.env.CLIENT_URL || 'http://localhost:5173';
    const resetUrl = `${clientBaseUrl}/reset-password/${resetToken}?email=${encodeURIComponent(user.email)}`;

    const displayName = user.name || user.ownerName || 'User';

    // Professional HTML Email Template
    const htmlMessage = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Rojmel - Password Reset</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 24px; color: #1f2937; }
    .card { max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 36px 32px; box-shadow: 0 4px 12px rgba(0,0,0,0.06); border: 1px solid #e5e7eb; }
    .brand { font-size: 28px; font-weight: 800; color: #1e40af; margin-bottom: 24px; letter-spacing: -0.5px; }
    .brand-accent { color: #16a34a; }
    .greeting { font-size: 18px; color: #111827; margin-bottom: 16px; font-weight: 600; }
    .text { font-size: 15px; color: #4b5563; line-height: 1.6; margin-bottom: 24px; }
    .btn-container { text-align: center; margin: 32px 0; }
    .btn { background: #2563eb; color: #ffffff !important; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-size: 15px; font-weight: 600; display: inline-block; letter-spacing: 0.2px; }
    .info-box { background-color: #eff6ff; border-left: 4px solid #3b82f6; padding: 12px 16px; border-radius: 4px; font-size: 13px; color: #1e40af; margin-bottom: 24px; }
    .fallback-link { word-break: break-all; font-size: 13px; color: #2563eb; line-height: 1.5; }
    .footer { font-size: 12px; color: #9ca3af; text-align: center; margin-top: 32px; border-top: 1px solid #e5e7eb; padding-top: 20px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">Roj<span class="brand-accent">mel</span></div>
    <div class="greeting">Hello ${displayName},</div>
    <div class="text">
      We received a request to reset the password for your Rojmel account (<strong>${user.email}</strong>).
      Click the button below to set a new password:
    </div>
    <div class="btn-container">
      <a href="${resetUrl}" target="_blank" class="btn">Reset My Password</a>
    </div>
    <div class="info-box">
      ⏰ This password reset link is valid for <strong>15 minutes only</strong>.
    </div>
    <div class="text" style="font-size: 13px;">
      If the button above does not work, copy and paste this link into your browser:<br>
      <a href="${resetUrl}" class="fallback-link">${resetUrl}</a>
    </div>
    <div class="text" style="font-size: 13px; color: #6b7280; margin-bottom: 0;">
      If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
    </div>
    <div class="footer">
      &copy; ${new Date().getFullYear()} Rojmel • Your Daily Business & Personal Money Ledger
    </div>
  </div>
</body>
</html>
    `;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Rojmel - Password Reset Request',
        html: htmlMessage,
      });

      return res.status(200).json(genericForgotResponse);
    } catch (emailError) {
      console.error('[Rojmel SMTP Error]:', emailError.message);

      return res.status(500).json({
        success: false,
        message: 'Failed to process password reset request. Please try again later.',
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to process forgot password request',
      error: error.message,
    });
  }
};

// @desc    Reset Password with token from email
// @route   POST /api/auth/reset-password/:token
// @access  Public

// @desc    Verify reset token & get user email for reset password page
// @route   GET /api/auth/reset-password/:token
// @access  Public
const verifyResetToken = async (req, res) => {
  try {
    const { token } = req.params;
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token',
      });
    }

    res.status(200).json({
      success: true,
      email: user.email,
      ownerName: user.ownerName,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to verify token',
      error: error.message,
    });
  }
};

const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const newPassword = (req.body && (req.body.newPassword || req.body.password)) || ""; const confirmPassword = (req.body && req.body.confirmPassword) || "";

    if (!newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password is required',
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long',
      });
    }

    if (!confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Confirm password is required',
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password and confirm password do not match',
      });
    }

    // Hash the token provided in URL
    const resetPasswordToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // Find user with matching token and valid expire time
    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token',
      });
    }

    // Set new password
    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    // Send response without exposing token in body
    return sendTokenResponse(user, 200, res, 'Password has been reset successfully');
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to reset password',
      error: error.message,
    });
  }
};

// @desc    Change Password (for logged in users)
// @route   PATCH /api/auth/change-password (or POST)
// @access  Private
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword, confirmNewPassword } = req.body || {};
    const effectiveConfirm = confirmPassword ?? confirmNewPassword;

    if (!currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password is required',
      });
    }

    if (!newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password is required',
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long',
      });
    }

    if (!effectiveConfirm) {
      return res.status(400).json({
        success: false,
        message: 'Confirm new password is required',
      });
    }

    if (newPassword !== effectiveConfirm) {
      return res.status(400).json({
        success: false,
        message: 'New password and confirm password do not match',
      });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    const isMatch = await user.matchPassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Current password is incorrect',
      });
    }

    user.password = newPassword;
    await user.save();

    // Refresh HttpOnly token cookie with new credentials
    const token = generateToken(user._id, user.role || 'admin');
    res.clearCookie('token', getCookieOptions(true));
    res.cookie('token', token, getCookieOptions(false));

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to change password',
      error: error.message,
    });
  }
};

// @desc    Logout user & clear cookie
// @route   POST /api/auth/logout
// @access  Private / Protected
const logoutUser = (req, res) => {
  const token = req.token || extractToken(req);
  if (token) {
    blacklistToken(token);
  }

  const clearOptions = getCookieOptions(true);
  res.clearCookie('token', clearOptions);
  res.cookie('token', '', clearOptions);

  res.status(200).json({
    success: true,
    message: 'Logged out successfully',
  });
};

// @desc    Get currently logged in user profile
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      data: req.user,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user profile',
      error: error.message,
    });
  }
};


// @desc    Get current user profile
// @route   GET /api/auth/profile
// @access  Private
const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.profileImage && typeof user.profileImage === 'string' && user.profileImage.startsWith('data:image/')) {
      user.profileImage = processProfileImage(user.profileImage, user._id, req);
      await user.save();
    }

    let subscriptionData = null;
    try {
      const now = new Date();
      // Auto-expire overdue active subscriptions
      await Subscription.updateMany(
        { user: user._id, status: 'active', endDate: { $lt: now } },
        { status: 'expired', paymentStatus: 'pending' }
      );

      const activeSub = await Subscription.findOne({
        user: user._id,
        status: 'active',
        endDate: { $gte: now },
      })
        .sort({ endDate: -1 })
        .populate('plan', 'code name duration durationDays billingCycle badge description features');

      if (activeSub) {
        if (user.paymentStatus !== 'completed') {
          user.paymentStatus = 'completed';
          await user.save();
        }
        const snap = extractSubscriptionPlanSnapshot(activeSub);
        const remainingDays = Math.max(
          0,
          Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
        );
        subscriptionData = {
          planId: snap.planId,
          planName: snap.planName,
          code: snap.code,
          price: Number(activeSub.price !== undefined ? activeSub.price : activeSub.amount) || 0,
          amount: Number(activeSub.amount) || 0,
          duration: snap.duration,
          durationDays: snap.durationDays,
          billingCycle: snap.billingCycle,
          features: snap.features,
          status: activeSub.status,
          approveStatus: activeSub.approveStatus || 'approve',
          isActive: true,
          paymentStatus: 'completed',
          paymentMethod: activeSub.paymentMethod,
          startDate: formatYMD(activeSub.startDate),
          endDate: formatYMD(activeSub.endDate),
          remainingDays,
        };
      } else {
        const latestSub = await Subscription.findOne({ user: user._id })
          .sort({ _id: -1 })
          .populate('plan', 'code name duration durationDays billingCycle badge description features');
        if (latestSub) {
          if (user.paymentStatus !== 'pending') {
            user.paymentStatus = 'pending';
            await user.save();
          }
          const snap = extractSubscriptionPlanSnapshot(latestSub);
          subscriptionData = {
            planId: snap.planId,
            planName: snap.planName,
            code: snap.code,
            price: Number(latestSub.price !== undefined ? latestSub.price : latestSub.amount) || 0,
            amount: Number(latestSub.amount) || 0,
            duration: snap.duration,
            durationDays: snap.durationDays,
            billingCycle: snap.billingCycle,
            features: snap.features,
            status: 'expired',
            approveStatus: latestSub.approveStatus || 'approve',
            isActive: false,
            paymentStatus: 'pending',
            paymentMethod: latestSub.paymentMethod,
            startDate: formatYMD(latestSub.startDate),
            endDate: formatYMD(latestSub.endDate),
            remainingDays: 0,
          };
        }
      }
    } catch (_) {}

    res.status(200).json({
      success: true,
      message: 'Profile fetched successfully',
      data: {
        _id: user._id,
        userId: user._id,
        username: user.username || user.name || user.ownerName || '',
        userName: user.name || user.ownerName || user.username || '',
        ownerName: user.ownerName || user.name || '',
        name: user.name || user.ownerName || '',
        email: user.email,
        mobile: user.mobile,
        shopName: user.shopName || '',
        businessType: user.businessType || '',
        city: user.city || '',
        address: user.address || '',
        profileImage: user.profileImage || null,
        role: user.role,
        planId: user.planId !== undefined ? user.planId : 1,
        currentPlan: user.currentPlan || 'Free Trial',
        paymentStatus: user.paymentStatus || 'completed',
        approveStatus: user.approveStatus || 'pending',
        subscription: subscriptionData,
        createdAt: formatDate(user.createdAt),
        updatedAt: formatDate(user.updatedAt),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user profile',
      error: error.message,
    });
  }
};

// @desc    Update user profile
// @route   PATCH /api/auth/profile
// @access  Private
const updateProfile = async (req, res) => {
  try {
    const {
      ownerName,
      name,
      username,
      mobile,
      shopName,
      businessType,
      city,
      address,
      profileImage,
    } = req.body || {};

    const user = await User.findById(req.user._id).select('-password');

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const effectiveName = name !== undefined ? name : ownerName;
    if (effectiveName !== undefined && String(effectiveName).trim()) {
      const trimmedName = String(effectiveName).trim();
      user.name = trimmedName;
      user.ownerName = trimmedName;
      user.username = trimmedName;
    } else if (username !== undefined && String(username).trim()) {
      user.username = String(username).trim();
    }

    if (mobile !== undefined) {
      const cleanMobile = String(mobile).trim();
      if (cleanMobile) {
        if (!/^[0-9]{10}$/.test(cleanMobile)) {
          return res.status(400).json({
            success: false,
            message: 'Mobile number must be exactly 10 digits',
          });
        }
        user.mobile = cleanMobile;
      }
    }

    if (shopName !== undefined) user.shopName = String(shopName).trim();
    if (businessType !== undefined) user.businessType = String(businessType).trim();
    if (city !== undefined) user.city = String(city).trim();
    if (address !== undefined) user.address = String(address).trim();

    if (profileImage !== undefined || (req.files && req.files.length > 0)) {
      user.profileImage = processProfileImage(
        profileImage,
        user._id,
        req,
        user.profileImage
      );
    }

    await user.save({ validateModifiedOnly: true });

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        _id: user._id,
        userId: user._id,
        username: user.username || user.name || user.ownerName || '',
        userName: user.name || user.ownerName || user.username || '',
        ownerName: user.ownerName,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        shopName: user.shopName,
        businessType: user.businessType,
        city: user.city,
        address: user.address,
        profileImage: user.profileImage || null,
        role: user.role,
        approveStatus: user.approveStatus || 'pending',
        createdAt: formatDate(user.createdAt),
        updatedAt: formatDate(user.updatedAt),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to update profile',
      error: error.message,
    });
  }
};

module.exports = {
  getProfile,
  updateProfile,
  checkEmailAvailability,
  registerUser,
  loginUser,
  logoutUser,
  forgotPassword,
  verifyResetToken,
  resetPassword,
  changePassword,
  getMe,
};

