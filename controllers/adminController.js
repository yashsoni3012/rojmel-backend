const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const { extractSubscriptionPlanSnapshot } = require('./subscriptionController');
const getSubscriptionExpiryFlags = require('../utils/subscriptionExpiry');
const { processProfileImage } = require('../utils/imageUploadHelper');
const { formatDate } = require('../utils/dateAndCategoryHelper');
const { extractToken, extractAdminToken, isTokenBlacklisted, blacklistToken } = require('../middleware/authMiddleware');
const generateToken = require('../utils/generateToken');
const sendEmail = require('../utils/sendEmail');
const { resetLoginEmailLimit } = require('../middleware/authRateLimit.middleware');
const { setCachedEmailExists, invalidateCachedEmail } = require('../config/redis');

const getAdminCookieOptions = (isClearing = false, req = null) => {
  const isHttps =
    process.env.NODE_ENV === 'production' ||
    Boolean(
      req?.secure ||
      String(req?.headers?.['x-forwarded-proto'] || '')
        .toLowerCase()
        .includes('https')
    );
  const options = {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  };
  if (process.env.COOKIE_DOMAIN) {
    options.domain = process.env.COOKIE_DOMAIN;
  }
  if (isClearing) {
    options.expires = new Date(0);
    options.maxAge = 0;
  } else {
    options.maxAge = 30 * 24 * 60 * 60 * 1000;
  }
  return options;
};

// Format admin profile data according to required structure
const formatAdminProfile = (admin) => ({
  _id: admin._id,
  userId: admin._id,
  username: admin.username || admin.name || admin.ownerName || '',
  userName: admin.name || admin.ownerName || admin.username || '',
  ownerName: admin.ownerName || admin.name || '',
  name: admin.name || admin.ownerName || '',
  email: admin.email || '',
  mobile: admin.mobile || '',
  shopName: admin.shopName || '',
  businessType: admin.businessType || '',
  city: admin.city || '',
  address: admin.address || '',
  role: admin.role || 'admin',
  profileImage: admin.profileImage || null,
  createdAt: formatDate(admin.createdAt),
  updatedAt: formatDate(admin.updatedAt),
});

// Helper to resolve authenticated admin user from request
const resolveAdminUser = async (req) => {
  if (req.user && req.user._id) {
    return await User.findById(req.user._id).select('-password');
  }

  const token = extractAdminToken(req);
  if (!token || isTokenBlacklisted(token)) {
    return null;
  }

  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'your_super_secret_jwt_key'
    );
    const userIdFromToken = decoded.userId !== undefined ? decoded.userId : decoded.id;
    const user = await User.findById(userIdFromToken).select('-password');
    return user || null;
  } catch (e) {
    return null;
  }
};

// @desc    Get Admin Profile
// @route   GET /api/admin/profile
// @access  Private / Protected
const getAdminProfile = async (req, res) => {
  try {
    const admin = await resolveAdminUser(req);

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Profile fetched successfully',
      data: formatAdminProfile(admin),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch admin profile',
      error: error.message,
    });
  }
};

// @desc    Update Admin Profile
// @route   PATCH /api/admin/profile (or PUT)
// @access  Private / Protected
const updateAdminProfile = async (req, res) => {
  try {
    const admin = await resolveAdminUser(req);

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const {
      name,
      ownerName,
      mobile,
      email,
      profileImage,
      shopName,
      businessType,
      city,
      address,
    } = req.body || {};

    // Validate and update name / ownerName
    const newName = name || ownerName;
    if (newName !== undefined) {
      if (typeof newName !== 'string' || newName.trim().length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Name must be at least 2 characters long',
        });
      }
      admin.name = newName.trim();
      admin.ownerName = newName.trim();
    }

    // Validate and update mobile
    if (mobile !== undefined) {
      const cleanedMobile = String(mobile).trim();
      const mobileRegex = /^[0-9]{10}$/;
      if (!mobileRegex.test(cleanedMobile)) {
        return res.status(400).json({
          success: false,
          message: 'Mobile number must be exactly 10 digits',
        });
      }
      admin.mobile = cleanedMobile;
    }

    // Validate and update email
    if (email !== undefined) {
      const normalizedEmail = email.toLowerCase().trim();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address',
        });
      }

      // Check if email already used by another account
      const existingUser = await User.findOne({
        email: normalizedEmail,
        _id: { $ne: admin._id },
      });
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'Email address already in use by another account',
        });
      }

      admin.email = normalizedEmail;
    }

    // Update shopName
    if (shopName !== undefined) {
      admin.shopName = String(shopName).trim();
    }

    // Update businessType
    if (businessType !== undefined) {
      admin.businessType = String(businessType).trim();
    }

    // Update city
    if (city !== undefined) {
      admin.city = String(city).trim();
    }

    // Update address
    if (address !== undefined) {
      admin.address = String(address).trim();
    }

    // Validate and update profileImage (saves Base64 or uploaded file to /uploads/profiles and stores clean URL)
    if (profileImage !== undefined || (req.files && req.files.length > 0)) {
      admin.profileImage = processProfileImage(
        profileImage,
        admin._id,
        req,
        admin.profileImage
      );
    }

    // Save changes
    await admin.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: formatAdminProfile(admin),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update admin profile',
      error: error.message,
    });
  }
};

// @desc    Get all users / vendors (Super Admin only - High Security)
// @route   GET /api/admin/all-users (or /api/admin/vendors)
// @access  Private / Super Admin
const getAllUsers = async (req, res) => {
  try {
    const {
      page = 1,
      limit,
      item_per_page,
      search,
      role,
      isActive,
      status,
      planId,
      sortBy = '_id',
      order = 'desc',
    } = req.query || {};

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit || item_per_page, 10) || 20);
    const skip = (pageNum - 1) * limitNum;

    // Filter query
    const query = {};

    if (role) {
      query.role = String(role).trim();
    }

    const activeFilterRaw = isActive !== undefined ? isActive : status;
    if (activeFilterRaw !== undefined && activeFilterRaw !== '' && activeFilterRaw !== 'all') {
      const norm = String(activeFilterRaw).trim().toLowerCase();
      if (['true', '1', 'active'].includes(norm)) {
        query.isActive = { $ne: false };
      } else if (['false', '0', 'inactive'].includes(norm)) {
        query.isActive = false;
      }
    }

    if (String(req.query.excludeSuperAdmin || '').toLowerCase() === 'true' && !query.role) {
      query.role = { $ne: 'super_admin' };
    }

    if (planId !== undefined && planId !== '') {
      query.planId = Number(planId);
    }

    if (search && String(search).trim()) {
      const term = String(search).trim();
      const regex = new RegExp(term, 'i');
      query.$or = [
        { name: regex },
        { ownerName: regex },
        { username: regex },
        { email: regex },
        { mobile: regex },
        { shopName: regex },
        { city: regex },
        { businessType: regex },
      ];
    }

    const sortOrder = String(order).toLowerCase() === 'asc' ? 1 : -1;
    const sortOptions = { [sortBy]: sortOrder };

    const total_items = await User.countDocuments(query);
    const users = await User.find(query)
      .select('-password')
      .sort(sortOptions)
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Return clean summary list format
    const formattedUsers = users.map((u) => ({
      _id: u._id,
      role: u.role || 'vendor',
      username: u.username || '',
      ownerName: u.ownerName || u.name || '',
      shopName: u.shopName || '',
      email: u.email,
      mobile: u.mobile,
      profileImage: u.profileImage || null,
      isActive: u.isActive !== false,
      createdAt: formatDate(u.createdAt),
    }));

    const total_page = Math.ceil(total_items / limitNum) || 1;

    res.status(200).json({
      success: true,
      message: 'Users fetched successfully',
      pagination: {
        total_items,
        total_page,
        current_page: pageNum,
        item_per_page: limitNum,
        has_more: pageNum < total_page,
      },
      data: formattedUsers,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch users',
      error: error.message,
    });
  }
};

// @desc    Get single user / vendor by ID (Super Admin only - High Security)
// @route   GET /api/admin/all-users/:id (or /api/admin/vendors/:id)
// @access  Private / Super Admin
const getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    const numId = Number(id);

    const user = await User.findById(numId).select('-password').lean();
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    const activeSub = await Subscription.findOne({
      user: user._id,
      status: 'active',
    })
      .sort({ endDate: -1 })
      .populate('plan', 'code name duration durationDays billingCycle badge description')
      .lean();

    let subData = null;
    if (activeSub) {
      const snap = extractSubscriptionPlanSnapshot(activeSub);
      const now = new Date();
      const remainingDays = Math.max(
        0,
        Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
      );
      subData = {
        _id: activeSub._id,
        planId: snap.planId || user.planId || 1,
        planName: snap.planName || user.currentPlan || 'Free Plan',
        code: snap.code || 'free',
        price: Number(activeSub.price !== undefined ? activeSub.price : activeSub.amount) || 0,
        amount: Number(activeSub.amount) || 0,
        duration: snap.duration || '30 Days',
        durationDays: snap.durationDays || 30,
        billingCycle: snap.billingCycle || 'free',
        status: activeSub.status,
        paymentStatus: activeSub.paymentStatus,
        paymentMethod: activeSub.paymentMethod,
        startDate: formatDate(activeSub.startDate),
        endDate: formatDate(activeSub.endDate),
        remainingDays,
        ...getSubscriptionExpiryFlags(activeSub.status, remainingDays),
      };
    }

    res.status(200).json({
      success: true,
      message: 'User details fetched successfully',
      data: {
        _id: user._id,
        userId: user._id,
        ownerName: user.ownerName || user.name || '',
        name: user.name || user.ownerName || '',
        username: user.username || user.name || user.ownerName || '',
        email: user.email,
        mobile: user.mobile,
        shopName: user.shopName || '',
        businessType: user.businessType || '',
        city: user.city || '',
        address: user.address || '',
        role: user.role || 'admin',
        isActive: user.isActive !== false,
        subscription: subData,
        profileImage: user.profileImage || null,
        createdAt: formatDate(user.createdAt),
        updatedAt: formatDate(user.updatedAt),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user details',
      error: error.message,
    });
  }
};

// @desc    Super Admin Login
// @route   POST /api/admin/login
// @access  Public
const adminLogin = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (!email || !String(email).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Admin email is required',
      });
    }

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required',
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user || String(user.role || '').toLowerCase().trim() !== 'super_admin') {
      return res.status(401).json({
        success: false,
        message: 'Invalid Super Admin credentials',
      });
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Super Admin credentials',
      });
    }

    await resetLoginEmailLimit(normalizedEmail);

    const token = generateToken(user._id, 'super_admin');
    res.clearCookie('adminToken', getAdminCookieOptions(true, req));
    res.cookie('adminToken', token, getAdminCookieOptions(false, req));

    return res.status(200).json({
      success: true,
      message: 'Super Admin logged in successfully',
      token,
      data: formatAdminProfile(user),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to login as Super Admin',
      error: error.message,
    });
  }
};

// @desc    Super Admin Logout
// @route   POST /api/admin/logout
// @access  Private / Super Admin
const adminLogout = (req, res) => {
  const token = req.token || extractAdminToken(req);
  if (token) {
    blacklistToken(token);
  }
  const clearOptions = getAdminCookieOptions(true, req);
  res.clearCookie('adminToken', clearOptions);
  res.cookie('adminToken', '', clearOptions);

  return res.status(200).json({
    success: true,
    message: 'Super Admin logged out successfully',
  });
};

// @desc    Super Admin Forgot Password (sends reset link via Nodemailer SMTP)
// @route   POST /api/admin/forgot-password
// @access  Public
const adminForgotPassword = async (req, res) => {
  try {
    const { email } = req.body || {};

    if (!email || !String(email).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide your Super Admin email address',
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail, role: 'super_admin' });

    const genericResponse = {
      success: true,
      message: 'If a Super Admin account with that email exists, a password reset link has been sent.',
    };

    if (!user) {
      return res.status(200).json(genericResponse);
    }

    const resetToken = user.getResetPasswordToken();
    await user.save({ validateBeforeSave: false });

    const clientBaseUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
    const resetUrl = `${clientBaseUrl}/admin/reset-password/${resetToken}?email=${encodeURIComponent(user.email)}`;
    const displayName = user.name || user.ownerName || 'Super Admin';

    const htmlMessage = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Rojmel Super Admin - Password Reset</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 24px; color: #1f2937; }
    .card { max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 36px 32px; box-shadow: 0 4px 12px rgba(0,0,0,0.06); border: 1px solid #e5e7eb; }
    .brand { font-size: 26px; font-weight: 800; color: #163B50; margin-bottom: 20px; }
    .brand-accent { color: #10A878; }
    .btn { background: #10A878; color: #ffffff !important; padding: 13px 30px; text-decoration: none; border-radius: 8px; font-size: 15px; font-weight: 600; display: inline-block; }
    .info-box { background-color: #ecfdf5; border-left: 4px solid #10A878; padding: 12px 16px; border-radius: 4px; font-size: 13px; color: #065f46; margin: 20px 0; }
    .footer { font-size: 12px; color: #9ca3af; text-align: center; margin-top: 28px; border-top: 1px solid #e5e7eb; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">Roj<span class="brand-accent">mel</span> Super Admin</div>
    <p>Hello <strong>${displayName}</strong>,</p>
    <p>We received a request to reset the password for your Super Admin console (<strong>${user.email}</strong>).</p>
    <div style="text-align: center; margin: 28px 0;">
      <a href="${resetUrl}" target="_blank" class="btn">Reset Super Admin Password</a>
    </div>
    <div class="info-box">This reset link is valid for <strong>15 minutes only</strong>.</div>
    <p style="font-size: 13px; word-break: break-all;">Fallback link: <a href="${resetUrl}">${resetUrl}</a></p>
    <div class="footer">&copy; ${new Date().getFullYear()} Rojmel Admin Console</div>
  </div>
</body>
</html>`;

    try {
      await sendEmail({
        email: user.email,
        subject: 'Rojmel Super Admin - Password Reset Request',
        html: htmlMessage,
      });
      return res.status(200).json(genericResponse);
    } catch (emailError) {
      console.error('[Rojmel Admin SMTP Error]:', emailError.message);
      return res.status(500).json({
        success: false,
        message: 'Failed to send reset email. Please verify SMTP configuration.',
      });
    }
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to process forgot password request',
      error: error.message,
    });
  }
};

// @desc    Verify Super Admin Reset Token
// @route   GET /api/admin/reset-password/:token
// @access  Public
const adminVerifyResetToken = async (req, res) => {
  try {
    const { token } = req.params;
    const resetPasswordToken = crypto.createHash('sha256').update(token).digest('hex');

    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() },
      role: 'super_admin',
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token',
      });
    }

    return res.status(200).json({
      success: true,
      email: user.email,
      ownerName: user.ownerName,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to verify reset token',
      error: error.message,
    });
  }
};

// @desc    Reset Super Admin Password
// @route   POST /api/admin/reset-password/:token
// @access  Public
const adminResetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const newPassword = (req.body && (req.body.newPassword || req.body.password)) || '';
    const confirmPassword = (req.body && req.body.confirmPassword) || '';

    if (!newPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password is required',
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long',
      });
    }

    if (confirmPassword && newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password and confirm password do not match',
      });
    }

    const resetPasswordToken = crypto.createHash('sha256').update(token).digest('hex');
    const user = await User.findOne({
      resetPasswordToken,
      resetPasswordExpire: { $gt: Date.now() },
      role: 'super_admin',
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired password reset token',
      });
    }

    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Super Admin password has been reset successfully. Please sign in.',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to reset password',
      error: error.message,
    });
  }
};

// @desc    Update user / vendor by ID (Super Admin only)
// @route   PATCH /api/admin/all-users/:id
// @access  Private / Super Admin
const updateUserById = async (req, res) => {
  try {
    const numId = Number(req.params.id);
    if (isNaN(numId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }

    const user = await User.findById(numId).select('-password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const {
      ownerName,
      name,
      username,
      email,
      mobile,
      shopName,
      businessType,
      city,
      address,
      isActive,
    } = req.body || {};

    const newName = ownerName || name || username;
    if (newName !== undefined) {
      if (String(newName).trim().length < 2) {
        return res.status(400).json({ success: false, message: 'Name must be at least 2 characters long' });
      }
      user.ownerName = String(newName).trim();
      user.name = String(newName).trim();
      user.username = String(newName).trim();
    }

    if (mobile !== undefined) {
      const cleaned = String(mobile).trim();
      if (!/^[0-9]{10}$/.test(cleaned)) {
        return res.status(400).json({ success: false, message: 'Mobile number must be exactly 10 digits' });
      }
      user.mobile = cleaned;
    }

    if (email !== undefined) {
      const normalized = String(email).toLowerCase().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
      }
      const dup = await User.findOne({ email: normalized, _id: { $ne: user._id } });
      if (dup) {
        return res.status(409).json({ success: false, message: 'Email is already registered to another user' });
      }
      if (user.email && user.email !== normalized) {
        await invalidateCachedEmail(user.email);
      }
      user.email = normalized;
      await setCachedEmailExists(normalized, true, 300);
    }

    if (shopName !== undefined) user.shopName = String(shopName).trim();
    if (businessType !== undefined) user.businessType = String(businessType).trim();
    if (city !== undefined) user.city = String(city).trim();
    if (address !== undefined) user.address = String(address).trim();

    if (isActive !== undefined) {
      if (isActive === true || isActive === false) {
        user.isActive = isActive;
      } else {
        const norm = String(isActive).trim().toLowerCase();
        if (['true', '1', 'active'].includes(norm)) user.isActive = true;
        else if (['false', '0', 'inactive'].includes(norm)) user.isActive = false;
        else {
          return res.status(400).json({
            success: false,
            message: 'Invalid isActive value. Expected true or false',
          });
        }
      }
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'User updated successfully',
      data: {
        _id: user._id,
        userId: user._id,
        ownerName: user.ownerName || user.name || '',
        name: user.name || user.ownerName || '',
        username: user.username || user.name || user.ownerName || '',
        email: user.email,
        mobile: user.mobile,
        shopName: user.shopName || '',
        businessType: user.businessType || '',
        city: user.city || '',
        address: user.address || '',
        role: user.role || 'admin',
        isActive: user.isActive !== false,
        profileImage: user.profileImage || null,
        createdAt: formatDate(user.createdAt),
        updatedAt: formatDate(user.updatedAt),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update user',
      error: error.message,
    });
  }
};

// @desc    Toggle user / vendor Active or Inactive status (Super Admin only)
// @route   PATCH /api/admin/all-users/:id/status
// @access  Private / Super Admin
const updateUserStatus = async (req, res) => {
  try {
    const numId = Number(req.params.id);
    if (isNaN(numId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }

    const user = await User.findById(numId).select('-password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let nextIsActive;
    if (req.body?.isActive !== undefined) {
      const raw = req.body.isActive;
      if (raw === true || raw === false) {
        nextIsActive = raw;
      } else {
        const norm = String(raw).trim().toLowerCase();
        if (['true', '1', 'active'].includes(norm)) nextIsActive = true;
        else if (['false', '0', 'inactive'].includes(norm)) nextIsActive = false;
      }
    } else if (req.body?.status !== undefined) {
      const norm = String(req.body.status).trim().toLowerCase();
      if (norm === 'active') nextIsActive = true;
      else if (norm === 'inactive') nextIsActive = false;
    } else {
      nextIsActive = user.isActive === false;
    }

    if (nextIsActive === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Invalid isActive value. Allowed values: true or false',
      });
    }

    user.isActive = nextIsActive;
    await user.save();

    return res.status(200).json({
      success: true,
      message: `Vendor account ${nextIsActive ? 'activated' : 'deactivated'} successfully`,
      data: {
        _id: user._id,
        ownerName: user.ownerName || user.name || '',
        shopName: user.shopName || '',
        email: user.email,
        mobile: user.mobile,
        isActive: user.isActive !== false,
        createdAt: formatDate(user.createdAt),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update vendor status',
      error: error.message,
    });
  }
};

const approveUserById = updateUserStatus;

// @desc    Delete user / vendor by ID (Super Admin only)
// @route   DELETE /api/admin/all-users/:id
// @access  Private / Super Admin
const deleteUserById = async (req, res) => {
  try {
    const numId = Number(req.params.id);
    if (isNaN(numId)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID' });
    }

    const user = await User.findById(numId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (String(user.role || '').toLowerCase() === 'super_admin' || user._id === req.user?._id) {
      return res.status(400).json({
        success: false,
        message: 'Super Admin account cannot be deleted',
      });
    }

    // Subscription and payment history must NEVER be deleted — only mark open subscriptions cancelled
    await Subscription.updateMany(
      { user: user._id, status: { $in: ['active', 'pending'] } },
      {
        $set: {
          status: 'cancelled',
          notes: 'Vendor account deleted (subscription & payment history preserved)',
        },
      }
    );
    await User.findByIdAndDelete(numId);
    await invalidateCachedEmail(user.email);

    return res.status(200).json({
      success: true,
      message: 'User deleted successfully',
      data: { _id: numId },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete user',
      error: error.message,
    });
  }
};

module.exports = {
  adminLogin,
  adminLogout,
  adminForgotPassword,
  adminVerifyResetToken,
  adminResetPassword,
  getAdminProfile,
  updateAdminProfile,
  getAllUsers,
  getUserById,
  updateUserById,
  updateUserStatus,
  approveUserById,
  deleteUserById,
};
