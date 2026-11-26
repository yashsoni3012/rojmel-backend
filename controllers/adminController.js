const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Subscription = require('../models/Subscription');
const { SubscriptionPlan } = require('../models/SubscriptionPlan');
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

  const token = extractToken(req);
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
// @route   GET /api/admin/users (or /api/admin/vendors)
// @access  Private / Super Admin
const getAllUsers = async (req, res) => {
  try {
    const {
      page = 1,
      limit,
      item_per_page,
      search,
      role,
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

    // Attach active subscription to each user
    const usersWithSubscriptions = await Promise.all(
      users.map(async (u) => {
        const now = new Date();
        // Auto-expire overdue subscriptions for this user
        await Subscription.updateMany(
          { user: u._id, status: 'active', endDate: { $lt: now } },
          { status: 'expired', paymentStatus: 'pending' }
        );

        const activeSub = await Subscription.findOne({
          user: u._id,
          status: 'active',
          endDate: { $gte: now },
        })
          .sort({ endDate: -1 })
          .populate('plan', 'code name duration durationDays billingCycle')
          .lean();

        let effectivePaymentStatus = u.paymentStatus || 'completed';
        if (!activeSub && effectivePaymentStatus !== 'pending') {
          const hasAnyExpired = await Subscription.exists({ user: u._id });
          if (hasAnyExpired) {
            effectivePaymentStatus = 'pending';
            await User.findByIdAndUpdate(u._id, { paymentStatus: 'pending' });
          }
        }

        let subData = null;
        if (activeSub) {
          const remainingDays = Math.max(
            0,
            Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
          );
          subData = {
            _id: activeSub._id,
            planId: activeSub.plan ? (activeSub.plan._id || activeSub.plan) : (u.planId || 1),
            planName: activeSub.planName || u.currentPlan || 'Free Trial',
            code: activeSub.plan ? activeSub.plan.code : 'free',
            price: Number(activeSub.price !== undefined ? activeSub.price : activeSub.amount) || 0,
            amount: Number(activeSub.amount) || 0,
            duration: activeSub.plan ? activeSub.plan.duration : '365 Days',
            durationDays: activeSub.plan ? activeSub.plan.durationDays : 365,
            billingCycle: activeSub.plan ? activeSub.plan.billingCycle : 'trial',
            status: activeSub.status,
            isActive: true,
            paymentStatus: 'completed',
            paymentMethod: activeSub.paymentMethod,
            startDate: formatDate(activeSub.startDate),
            endDate: formatDate(activeSub.endDate),
            remainingDays,
          };
        }

        return {
          _id: u._id,
          userId: u._id,
          ownerName: u.ownerName || u.name || '',
          name: u.name || u.ownerName || '',
          username: u.username || u.name || u.ownerName || '',
          email: u.email,
          mobile: u.mobile,
          shopName: u.shopName || '',
          businessType: u.businessType || '',
          city: u.city || '',
          address: u.address || '',
          role: u.role || 'admin',
          planId: u.planId !== undefined ? u.planId : 1,
          currentPlan: u.currentPlan || 'Free Trial',
          paymentStatus: effectivePaymentStatus,
          profileImage: u.profileImage || null,
          subscription: subData,
          createdAt: formatDate(u.createdAt),
          updatedAt: formatDate(u.updatedAt),
        };
      })
    );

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
      data: usersWithSubscriptions,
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
// @route   GET /api/admin/users/:id (or /api/admin/vendors/:id)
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
      .populate('plan', 'code name duration durationDays billingCycle')
      .lean();

    let subData = null;
    if (activeSub) {
      const now = new Date();
      const remainingDays = Math.max(
        0,
        Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
      );
      subData = {
        _id: activeSub._id,
        planId: activeSub.plan ? (activeSub.plan._id || activeSub.plan) : (user.planId || 1),
        planName: activeSub.planName || user.currentPlan || 'Free Trial',
        code: activeSub.plan ? activeSub.plan.code : 'free',
        price: Number(activeSub.price !== undefined ? activeSub.price : activeSub.amount) || 0,
        amount: Number(activeSub.amount) || 0,
        duration: activeSub.plan ? activeSub.plan.duration : '7 Days',
        durationDays: activeSub.plan ? activeSub.plan.durationDays : 7,
        billingCycle: activeSub.plan ? activeSub.plan.billingCycle : 'trial',
        status: activeSub.status,
        paymentStatus: activeSub.paymentStatus,
        paymentMethod: activeSub.paymentMethod,
        startDate: formatDate(activeSub.startDate),
        endDate: formatDate(activeSub.endDate),
        remainingDays,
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
        planId: user.planId !== undefined ? user.planId : 1,
        currentPlan: user.currentPlan || 'Free Trial',
        profileImage: user.profileImage || null,
        subscription: subData,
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

module.exports = {
  getAdminProfile,
  updateAdminProfile,
  getAllUsers,
  getUserById,
};
