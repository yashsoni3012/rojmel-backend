const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { processProfileImage } = require('../utils/imageUploadHelper');
const { formatDate } = require('../utils/dateAndCategoryHelper');
const { extractToken, isTokenBlacklisted } = require('../middleware/authMiddleware');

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
  role: admin.role || 'owner',
  profileImage: admin.profileImage || null,
  createdAt: formatDate(admin.createdAt),
  updatedAt: formatDate(admin.updatedAt),
});

// Helper to resolve authenticated admin user from request
const resolveAdminUser = async (req) => {
  if (req.user && req.user._id) {
    return await User.findById(req.user._id).select('-password');
  }

  const token = extractToken(req);
  if (!token || isTokenBlacklisted(token)) {
    return null;
  }

  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'your_super_secret_jwt_key'
    );
    const user = await User.findById(decoded.id).select('-password');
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

module.exports = {
  getAdminProfile,
  updateAdminProfile,
};
