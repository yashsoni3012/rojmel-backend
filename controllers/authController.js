const crypto = require('crypto');
const User = require('../models/User');
const generateToken = require('../utils/generateToken');
const sendEmail = require('../utils/sendEmail');
const { processProfileImage } = require('../utils/imageUploadHelper');
const { formatDate } = require('../utils/dateAndCategoryHelper');
const { blacklistToken, extractToken } = require('../middleware/authMiddleware');

// Helper to set secure HTTP-only cookie and send response WITHOUT exposing token in body
const sendTokenResponse = (user, statusCode, res, message) => {
  const token = generateToken(user._id);

  const isProduction = process.env.NODE_ENV === 'production';
  const cookieOptions = {
    httpOnly: true, // Prevents client-side script from accessing token (XSS protection)
    secure: isProduction, // HTTPS only in production
    sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-site in production, 'lax' for local dev
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    path: '/', // Cookie accessible across all routes
  };

  res.cookie('token', token, cookieOptions);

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
      profileImage: user.profileImage || null,
      createdAt: formatDate(user.createdAt),
      updatedAt: formatDate(user.updatedAt),
    },
  });
};

// @desc    Register a new user / shop owner
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
  try {
    const {
      ownerName,
      email,
      mobile,
      password,
      confirmPassword,
      shopName,
      businessType,
      city,
      address,
    } = req.body || {};

    // Validate required fields
    if (!ownerName || !ownerName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Owner name is required',
      });
    }

    if (ownerName.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Owner name must be at least 2 characters long',
      });
    }

    if (!email || !email.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Email is required',
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address',
      });
    }

    if (!mobile || !String(mobile).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Mobile number is required',
      });
    }

    const cleanedMobile = String(mobile).trim();
    const mobileRegex = /^[0-9]{10}$/;
    if (!mobileRegex.test(cleanedMobile)) {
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

    if (password.length < 8) {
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

    // Check if password and confirmPassword match
    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Password and Confirm Password do not match',
      });
    }

    // Check if user with this email already exists
    const userExists = await User.findOne({ email: normalizedEmail });
    if (userExists) {
      return res.status(409).json({
        success: false,
        message: 'User already exists with this email address',
      });
    }

    // Check if mobile number already exists
    const mobileExists = await User.findOne({ mobile: mobile.trim() });
    if (mobileExists) {
      return res.status(409).json({
        success: false,
        message: 'User already exists with this mobile number',
      });
    }

    // Create user
    const user = await User.create({
      ownerName: ownerName.trim(),
      name: ownerName.trim(),
      email: normalizedEmail,
      mobile: mobile.trim(),
      password,
      shopName: shopName ? shopName.trim() : '',
      businessType: businessType ? businessType.trim() : '',
      city: city ? city.trim() : '',
      address: address ? address.trim() : '',
    });

    // Send response without exposing token in body
    return sendTokenResponse(user, 201, res, 'User registered successfully');
  } catch (error) {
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

    // Send response without exposing token in body
    return sendTokenResponse(user, 200, res, 'Login successful');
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

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'No account found with this email address',
      });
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

      return res.status(200).json({
        success: true,
        message: `Password reset link sent to your email (${user.email}) successfully`,
        resetToken,
        resetUrl,
      });
    } catch (emailError) {
      console.error('[Rojmel SMTP Error]:', emailError.message);

      return res.status(500).json({
        success: false,
        message: `Failed to send email to ${user.email}. ${emailError.message}`,
        smtpHelp:
          'Please set your Gmail and 16-character Google App Password in .env (SMTP_EMAIL & SMTP_PASSWORD)',
        resetToken,
        resetUrl,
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
    const { currentPassword, newPassword, confirmPassword } = req.body || {};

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
    const token = generateToken(user._id);
    const isProduction = process.env.NODE_ENV === 'production';
    res.cookie('token', token, {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/',
    });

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

  const isProduction = process.env.NODE_ENV === 'production';
  const cookieOptions = {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    expires: new Date(0),
    maxAge: 0,
    path: '/',
  };

  res.clearCookie('token', cookieOptions);
  res.cookie('token', '', cookieOptions);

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
    const { ownerName, name, mobile, shopName, businessType, city, address, profileImage } = req.body || {};
    const user = await User.findById(req.user._id).select('-password');

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (ownerName !== undefined) {
      user.ownerName = ownerName.trim();
      user.name = ownerName.trim();
    }
    if (mobile !== undefined) user.mobile = String(mobile).trim();
    if (shopName !== undefined) user.shopName = shopName.trim();
    if (businessType !== undefined) user.businessType = businessType.trim();
    if (city !== undefined) user.city = city.trim();
    if (address !== undefined) user.address = address.trim();
    if (profileImage !== undefined || (req.files && req.files.length > 0)) {
      user.profileImage = processProfileImage(
        profileImage,
        user._id,
        req,
        user.profileImage
      );
    }
    const effectiveName = name || ownerName;
    if (effectiveName !== undefined) {
      user.name = effectiveName.trim();
      user.ownerName = effectiveName.trim();
    }

    await user.save();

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
        createdAt: formatDate(user.createdAt),
        updatedAt: formatDate(user.updatedAt),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update profile',
      error: error.message,
    });
  }
};

module.exports = {
  getProfile,
  updateProfile,
  registerUser,
  loginUser,
  logoutUser,
  forgotPassword,
  verifyResetToken,
  resetPassword,
  changePassword,
  getMe,
};

