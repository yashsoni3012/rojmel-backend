const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const { Coupon } = require('../models/Coupon');
const User = require('../models/User');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const jwt = require('jsonwebtoken');
const { extractToken, isTokenBlacklisted } = require('../middleware/authMiddleware');

const formatYMD = (date) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Resolves current user ID from auth token (supports both protected and optional-auth routes)
 */
const resolveUserId = async (req) => {
  if (req.user && (req.user.userId || req.user._id)) {
    return req.user.userId || req.user._id;
  }
  const token = extractToken(req);
  if (token && !isTokenBlacklisted(token)) {
    try {
      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET || 'your_super_secret_jwt_key'
      );
      return decoded.userId !== undefined ? decoded.userId : decoded.id;
    } catch (_) {
      return null;
    }
  }
  return null;
};

/**
 * Resolves a plan by numeric ID, string code, or name (with backward-compatible mappings)
 * The 4 simplified plans:
 * 1. Free Trial (7 Days)
 * 2. Monthly (₹69 / 30 Days)
 * 3. 3 Months (₹199 / 90 Days)
 * 4. 6 Months (₹379 / 180 Days)
 */
const resolvePlan = async (planIdentifier) => {
  if (!planIdentifier && planIdentifier !== 0) return null;

  // Make sure default 4 plans and coupons are in database
  await SubscriptionPlan.seedDefaultPlans();
  await Coupon.seedDefaultCoupons();

  // Try by numeric ID
  const numId = Number(planIdentifier);
  if (!isNaN(numId)) {
    const plan = await SubscriptionPlan.findById(numId);
    if (plan) return plan;
    // Fallback for legacy IDs > 4
    if (numId === 5) {
      return await SubscriptionPlan.findById(4);
    }
  }

  // Try by code or name
  if (typeof planIdentifier === 'string') {
    const trimmed = planIdentifier.trim().toLowerCase();

    // Map legacy names or codes to the 4 plans:
    // 1. Free Trial
    if (['free', 'free_trial', 'starter', 'starter free', 'trial', 'free trial', '7 days free trial', '7 days trial'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'free' });
    }
    // 2. Monthly (₹69)
    if (['monthly', '1_month', '1 month', '1month', 'pro', 'month', '69'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'monthly' });
    }
    // 3. 3 Months (₹199)
    if (['quarterly', '3_months', '3 months', '3months', '3 month', '149', '199'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'quarterly' });
    }
    // 4. 6 Months (₹379)
    if (['half_yearly', 'half-yearly', '6_months', '6 months', '6months', '6 month', 'premium', 'yearly', '449', '399', '379'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'half_yearly' });
    }

    const regex = new RegExp(`^${trimmed}$`, 'i');
    const plan = await SubscriptionPlan.findOne({
      $or: [{ code: regex }, { name: regex }],
    });
    if (plan) return plan;
  }

  return null;
};

// @desc    Get all 4 simplified subscription plans:
//          1. Free Trial: ₹0 (7 Days - only once can apply)
//          2. Monthly: ₹69 (1 Month)
//          3. 3 Months: ₹199 (3 Months)
//          4. 6 Months: ₹379 (6 Months)
// @route   GET /api/subscription/plans
// @access  Public / Protected
const getPlans = async (req, res) => {
  try {
    await SubscriptionPlan.seedDefaultPlans();

    // Check if logged in user has already used the 7-day Free Trial
    let hasUsedFreeTrial = false;
    try {
      const userId = await resolveUserId(req);
      if (userId) {
        const used = await Subscription.findOne({
          user: userId,
          $or: [
            { plan: 1 },
            { amount: 0 },
            { paymentMethod: 'free' },
            { planName: /free/i },
            { planName: /trial/i },
          ],
        });
        if (used) hasUsedFreeTrial = true;
      }
    } catch (_) {}

    const plans = await SubscriptionPlan.find({ isActive: true }).sort({ _id: 1 }).lean();

    const formattedPlans = plans.map((plan) => {
      const isFree = plan.code === 'free' || plan._id === 1 || plan.price === 0;
      const cleanPrice = Number(plan.price !== undefined ? plan.price : plan.amount) || 0;
      const planIsActive = isFree ? (Boolean(plan.isActive) && !hasUsedFreeTrial) : Boolean(plan.isActive);

      return {
        _id: plan._id,
        name: plan.name,
        code: plan.code,
        price: cleanPrice,
        amount: cleanPrice,
        duration: plan.duration,
        durationDays: plan.durationDays,
        billingCycle: plan.billingCycle,
        badge: plan.badge,
        isPopular: plan.isPopular,
        trialAlreadyUsed: isFree ? hasUsedFreeTrial : undefined,
        description: plan.description,
        features: plan.features,
        isActive: planIsActive,
      };
    });

    res.status(200).json({
      success: true,
      count: formattedPlans.length,
      data: formattedPlans,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch subscription plans',
      error: error.message,
    });
  }
};

// @desc    Update a subscription plan (e.g., set custom discount percentage or original amount)
// @route   PUT /api/subscription/plans/:id
// @access  Protected / Admin
const updatePlan = async (req, res) => {
  try {
    const planId = Number(req.params.id);
    const plan = await SubscriptionPlan.findById(planId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Subscription plan not found',
      });
    }

    const {
      name,
      price,
      amount,
      originalAmount,
      discountPercentage,
      duration,
      durationDays,
      billingCycle,
      badge,
      isPopular,
      couponCode,
      description,
      features,
      isActive,
    } = req.body || {};

    if (name) plan.name = name;
    if (price !== undefined && price !== null && String(price).trim() !== '') {
      plan.price = Number(price);
      plan.amount = Number(price);
    }
    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      plan.amount = Number(amount);
      if (price === undefined) plan.price = Number(amount);
    }
    if (originalAmount !== undefined && originalAmount !== null && String(originalAmount).trim() !== '') {
      plan.originalAmount = Number(originalAmount);
    }
    if (discountPercentage !== undefined && discountPercentage !== null && String(discountPercentage).trim() !== '') {
      plan.discountPercentage = Number(discountPercentage);
    }
    if (duration) plan.duration = duration;
    if (durationDays !== undefined && durationDays !== null && String(durationDays).trim() !== '') {
      plan.durationDays = Number(durationDays);
    }
    if (billingCycle !== undefined) plan.billingCycle = billingCycle;
    if (badge !== undefined) plan.badge = badge;
    if (isPopular !== undefined) plan.isPopular = isPopular === true || isPopular === 'true';
    if (couponCode !== undefined) plan.couponCode = couponCode;
    if (description !== undefined) plan.description = description;
    if (features) {
      if (Array.isArray(features)) {
        plan.features = features;
      } else if (typeof features === 'string') {
        try {
          const parsed = JSON.parse(features);
          if (Array.isArray(parsed)) plan.features = parsed;
          else plan.features = [features];
        } catch {
          plan.features = features.split(',').map((s) => s.trim()).filter(Boolean);
        }
      }
    }
    if (isActive !== undefined) plan.isActive = isActive === true || isActive === 'true';

    await plan.save();

    res.status(200).json({
      success: true,
      message: 'Subscription plan updated successfully',
      data: plan,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update subscription plan',
      error: error.message,
    });
  }
};

// @desc    Validate and calculate coupon discount for a plan
// @route   POST /api/subscription/apply-coupon
// @access  Public / Protected
const applyCoupon = async (req, res) => {
  try {
    const { couponCode, coupon, planId, plan_id, planName } = req.body || {};
    const codeStr = String(couponCode || coupon || '').trim().toUpperCase();

    if (!codeStr) {
      return res.status(400).json({
        success: false,
        message: 'Coupon code is required',
      });
    }

    await Coupon.seedDefaultCoupons();
    const foundCoupon = await Coupon.findOne({ code: codeStr, isActive: true });
    if (!foundCoupon) {
      return res.status(404).json({
        success: false,
        message: 'Invalid or inactive coupon code',
      });
    }

    const targetPlanId = planId ?? plan_id ?? planName ?? 2; // Default to Pro if not passed
    const plan = await resolvePlan(targetPlanId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Plan not found',
      });
    }

    const orig = Number(plan.originalAmount !== undefined ? plan.originalAmount : plan.amount) || 0;
    let pct = foundCoupon.discountPercentage || 0;
    let discAmt = 0;
    let finalAmt = orig;

    if (plan.code === 'free' || orig === 0) {
      pct = 0;
      discAmt = 0;
      finalAmt = 0;
    } else if (foundCoupon.discountAmount && foundCoupon.discountAmount > 0) {
      discAmt = Math.min(orig, foundCoupon.discountAmount);
      finalAmt = Math.max(0, orig - discAmt);
      pct = foundCoupon.discountPercentage || Math.round((discAmt / orig) * 100);
    } else {
      discAmt = Math.round((orig * pct) / 100);
      finalAmt = Math.max(0, orig - discAmt);
    }

    res.status(200).json({
      success: true,
      message: `Coupon ${foundCoupon.code} applied successfully (${pct}% OFF)`,
      data: {
        couponCode: foundCoupon.code,
        discountPercentage: pct,
        description: foundCoupon.description,
        planId: plan._id,
        planName: plan.name,
        originalAmount: orig,
        discountAmount: discAmt,
        finalAmount: finalAmt,
        amount: finalAmt,
        price: finalAmt,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to apply coupon',
      error: error.message,
    });
  }
};

// @desc    Get all available active coupons
// @route   GET /api/subscription/coupons
// @access  Public / Protected
const getCoupons = async (req, res) => {
  try {
    await Coupon.seedDefaultCoupons();
    const coupons = await Coupon.find({ isActive: true }).sort({ discountPercentage: 1 });
    res.status(200).json({
      success: true,
      count: coupons.length,
      data: coupons,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch coupons',
      error: error.message,
    });
  }
};

// @desc    Create a new coupon code
// @route   POST /api/subscription/coupons
// @access  Protected / Admin
const createCoupon = async (req, res) => {
  try {
    const { code, discountPercentage, description, expiresAt } = req.body || {};
    if (!code || !discountPercentage) {
      return res.status(400).json({
        success: false,
        message: 'code and discountPercentage are required',
      });
    }

    const codeUpper = String(code).trim().toUpperCase();
    const existing = await Coupon.findOne({ code: codeUpper });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'Coupon code already exists',
      });
    }

    const coupon = await Coupon.create({
      code: codeUpper,
      discountPercentage: Number(discountPercentage),
      description: description || `${discountPercentage}% discount`,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    });

    res.status(201).json({
      success: true,
      message: 'Coupon created successfully',
      data: coupon,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to create coupon',
      error: error.message,
    });
  }
};

/**
 * Helper to build standardized user summary with only userId (_id) and ownerName
 */
const buildUserSummary = (userData, fallbackId) => {
  if (!userData && fallbackId === undefined) return null;
  const u = (userData && typeof userData === 'object') ? userData : {};
  const effectiveId = u._id !== undefined ? u._id : fallbackId;
  const effectiveOwnerName = u.ownerName || u.name || '';
  return {
    _id: effectiveId,
    ownerName: effectiveOwnerName,
  };
};

/**
 * Computes warning / overdue pop-up data for frontend modals
 */
const computePlanWarning = (status, remainingDays, planName) => {
  const isExpired = status === 'expired' || remainingDays === 0;
  const isExpiringSoon = !isExpired && remainingDays <= 2;
  const isOverdue = isExpired;
  const showPopup = isExpired || isExpiringSoon;

  let popupType = null;
  let popupTitle = null;
  let popupMessage = null;

  if (isExpired) {
    popupType = 'expired';
    popupTitle = 'Plan Expired';
    popupMessage = `Your ${planName || 'subscription'} plan validity has expired. Please renew or upgrade your plan to continue using all features.`;
  } else if (isExpiringSoon) {
    popupType = 'warning';
    popupTitle = 'Plan Expiring Soon';
    popupMessage = `Your ${planName || 'subscription'} plan will overdue soon! Only ${remainingDays} day${remainingDays === 1 ? '' : 's'} remaining. Renew now to avoid any interruption.`;
  }

  return {
    remainingDays,
    isExpiringSoon,
    isExpired,
    isOverdue,
    showPopup,
    popupType,
    popupTitle,
    popupMessage,
  };
};

// @desc    Get active/current subscription of logged-in user
// @route   GET /api/subscription/my-subscription
// @access  Protected
const getMySubscription = async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const currentUser = await User.findById(userId)
      .select('_id ownerName name')
      .lean();
    const userSummary = buildUserSummary(currentUser, userId);

    const now = new Date();

    // 1. Find active subscription that has not expired
    let activeSub = await Subscription.findOne({
      user: userId,
      status: 'active',
      endDate: { $gte: now },
    })
      .sort({ endDate: -1 })
      .populate('user', '_id ownerName name')
      .populate('plan', 'name code duration durationDays');

    // 2. If no active sub found, check if user ever had any subscription
    if (!activeSub) {
      const existingCount = await Subscription.countDocuments({ user: userId });

      // If user is new / has never had any subscription, grant the 7-day Free Plan
      if (existingCount === 0) {
        await SubscriptionPlan.seedDefaultPlans();
        const freePlan = (await SubscriptionPlan.findOne({ code: 'free' })) || {
          _id: 1,
          name: 'Free Trial',
          amount: 0,
          originalAmount: 0,
          durationDays: 365,
        };

        const startDate = new Date();
        const endDate = new Date(startDate.getTime() + 365 * 24 * 60 * 60 * 1000);

        activeSub = await Subscription.create({
          user: userId,
          plan: freePlan._id,
          planName: freePlan.name,
          originalAmount: 0,
          discountPercentage: 0,
          discountAmount: 0,
          amount: 0,
          couponCode: '',
          paymentMethod: 'free',
          paymentStatus: 'completed',
          status: 'active',
          approveStatus: 'approve',
          startDate,
          endDate,
          notes: 'Automatic 7-day Free access for new user (single-use trial)',
        });
      } else {
        // Return latest expired or pending subscription
        const latestSub = await Subscription.findOne({ user: userId })
          .sort({ _id: -1 })
          .populate('user', '_id ownerName name')
          .populate('plan', 'name code duration durationDays');

        if (latestSub) {
          const isPendingApproval = latestSub.status === 'pending' || latestSub.approveStatus === 'pending';
          if (!isPendingApproval && latestSub.status === 'active' && new Date(latestSub.endDate) < now) {
            await Subscription.findByIdAndUpdate(latestSub._id, {
              status: 'expired',
              paymentStatus: 'pending',
            });
          }
          if (!isPendingApproval) {
            await User.findByIdAndUpdate(userId, { paymentStatus: 'pending' });
          }

          const subObj = latestSub.toJSON();
          const effectiveStatus = isPendingApproval
            ? 'pending'
            : latestSub.approveStatus === 'cancel' || latestSub.status === 'cancelled'
            ? 'cancelled'
            : 'expired';
          const warning = computePlanWarning(effectiveStatus, 0, subObj.planName);
          const cleanPrice = Number(subObj.price !== undefined ? subObj.price : subObj.amount) || 0;
          const populatedUser = (latestSub.user && typeof latestSub.user === 'object') ? latestSub.user : userSummary;
          const uSummary = buildUserSummary(populatedUser, userId);

          return res.status(200).json({
            success: true,
            data: {
              _id: latestSub._id,
              planId: latestSub.plan ? (latestSub.plan._id || latestSub.plan) : undefined,
              planName: subObj.planName,
              price: cleanPrice,
              amount: cleanPrice,
              paymentMethod: subObj.paymentMethod,
              paymentStatus: isPendingApproval ? subObj.paymentStatus : (effectiveStatus === 'cancelled' ? 'cancelled' : 'pending'),
              status: effectiveStatus,
              approveStatus: latestSub.approveStatus || (isPendingApproval ? 'pending' : 'approve'),
              isActive: false,
              ...warning,
              startDate: subObj.startDate,
              endDate: subObj.endDate,
              user: uSummary,
            },
          });
        }
      }
    }

    if (!activeSub) {
      return res.status(404).json({
        success: false,
        message: 'No subscription found for this user',
      });
    }

    const subObj = activeSub.toJSON();
    const remainingDays = Math.max(
      0,
      Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
    );

    const warning = computePlanWarning(activeSub.status, remainingDays, subObj.planName);
    const cleanPrice = Number(activeSub.price !== undefined ? activeSub.price : subObj.amount) || 0;
    const populatedUser = (activeSub.user && typeof activeSub.user === 'object') ? activeSub.user : userSummary;
    const uSummary = buildUserSummary(populatedUser, userId);

    const normalizedPayStatus =
      activeSub.paymentStatus === 'paid' || activeSub.paymentStatus === 'not_required' || activeSub.paymentStatus === 'completed'
        ? 'completed'
        : activeSub.paymentStatus;

    res.status(200).json({
      success: true,
      data: {
        _id: activeSub._id,
        planId: activeSub.plan ? (activeSub.plan._id || activeSub.plan) : undefined,
        planName: subObj.planName,
        price: cleanPrice,
        amount: cleanPrice,
        paymentMethod: subObj.paymentMethod,
        paymentStatus: normalizedPayStatus,
        status: activeSub.status,
        approveStatus: activeSub.approveStatus || 'approve',
        isActive: true,
        ...warning,
        startDate: subObj.startDate,
        endDate: subObj.endDate,
        user: uSummary,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch current subscription',
      error: error.message,
    });
  }
};

// @desc    Purchase / Subscribe to a plan
// @route   POST /api/subscription/purchase
// @access  Protected
const purchaseSubscription = async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const currentUser = await User.findById(userId)
      .select('_id ownerName name')
      .lean();
    const userSummary = buildUserSummary(currentUser, userId);

    const {
      planId,
      plan_id,
      planName,
      paymentMethod = 'cash',
      paymentStatus: reqPaymentStatus,
      notes,
      autoActivate,
    } = req.body || {};

    const targetPlanIdentifier = planId ?? plan_id ?? planName;
    if (!targetPlanIdentifier && targetPlanIdentifier !== 0) {
      return res.status(400).json({
        success: false,
        message: 'Plan ID or Plan Name is required',
      });
    }

    const plan = await resolvePlan(targetPlanIdentifier);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Subscription plan not found',
      });
    }

    const method = String(paymentMethod).toLowerCase().trim();
    const now = new Date();
    const durationDays = plan.durationDays || 30;
    const startDate = now;
    const endDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    const finalAmount = Number(plan.price !== undefined ? plan.price : plan.amount) || 0;

    // All subscription purchases start with approveStatus: 'pending' until Super Admin approves
    const approveStatus = 'pending';
    const status = 'pending';
    let paymentStatus = 'pending';

    const rawReqPay = reqPaymentStatus !== undefined ? String(reqPaymentStatus).trim().toLowerCase() : '';
    if (['completed', 'complete', 'paid', 'true', 'success'].includes(rawReqPay)) {
      paymentStatus = 'completed';
    } else if (finalAmount === 0 || plan.code === 'free' || plan._id === 1) {
      paymentStatus = 'completed';
    }

    const subscription = await Subscription.create({
      userId,
      user: userId,
      plan: plan._id,
      planName: plan.name,
      price: finalAmount,
      amount: finalAmount,
      originalAmount: finalAmount,
      discountPercentage: 0,
      discountAmount: 0,
      couponCode: '',
      paymentMethod: method,
      paymentStatus,
      status,
      approveStatus,
      startDate,
      endDate,
      notes: typeof notes === 'string' ? notes.trim() : `Subscription request for ${plan.name} plan via ${method}`,
    });

    res.status(201).json({
      success: true,
      message: 'Subscription request submitted successfully and is pending Super Admin approval',
      data: {
        _id: subscription._id,
        planId: plan._id,
        planName: plan.name,
        price: finalAmount,
        amount: finalAmount,
        paymentMethod: method,
        paymentStatus,
        status,
        approveStatus,
        isActive: false,
        startDate: formatYMD(startDate),
        endDate: formatYMD(endDate),
        user: userSummary,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to process subscription purchase',
      error: error.message,
    });
  }
};

// @desc    Get subscription history of user
// @route   GET /api/subscription/history
// @access  Protected
const getSubscriptionHistory = async (req, res) => {
  try {
    const userId = await resolveUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const currentUser = await User.findById(userId)
      .select('_id ownerName name')
      .lean();
    const defaultUserSummary = buildUserSummary(currentUser, userId);

    const now = new Date();
    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const [history, totalItems] = await Promise.all([
      Subscription.find({ user: userId })
        .populate('user', '_id ownerName name')
        .populate('plan', 'name code duration')
        .sort({ _id: -1 })
        .skip(skip)
        .limit(itemPerPage),
      Subscription.countDocuments({ user: userId }),
    ]);

    const formattedHistory = history.map((item) => {
      let st = item.status;
      if (st === 'active' && new Date(item.endDate) < now) {
        st = 'expired';
      }
      const cleanPrice = Number(item.price !== undefined ? item.price : item.amount) || 0;
      const uSummary = buildUserSummary(item.user, userId) || defaultUserSummary;

      return {
        _id: item._id,
        planId: item.plan ? (item.plan._id || item.plan) : undefined,
        planName: item.planName,
        price: cleanPrice,
        amount: item.amount,
        paymentMethod: item.paymentMethod,
        paymentStatus: item.paymentStatus,
        status: st,
        approveStatus: item.approveStatus || (st === 'cancelled' ? 'cancel' : st === 'pending' ? 'pending' : 'approve'),
        startDate: formatYMD(item.startDate),
        endDate: formatYMD(item.endDate),
        user: uSummary,
      };
    });

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      ...pagInfo,
      data: formattedHistory,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch subscription history',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Approve, Cancel, or Set Pending for a subscription request
// @route   PATCH /api/subscription/approve/:id (and /api/subscription/activate/:id)
// @access  Private / Super Admin
const activateSubscription = async (req, res) => {
  try {
    const subId = Number(req.params.id);
    if (isNaN(subId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid subscription ID',
      });
    }

    const subscription = await Subscription.findById(subId)
      .populate('user', '_id ownerName name');
    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription record not found',
      });
    }

    const rawApprove = req.body?.approveStatus !== undefined
      ? String(req.body.approveStatus).trim().toLowerCase()
      : 'approve';

    let targetApproveStatus = 'approve';
    if (['approve', 'approved', 'active'].includes(rawApprove)) {
      targetApproveStatus = 'approve';
    } else if (['cancel', 'cancelled', 'canceled', 'reject', 'rejected'].includes(rawApprove)) {
      targetApproveStatus = 'cancel';
    } else if (rawApprove === 'pending') {
      targetApproveStatus = 'pending';
    } else {
      return res.status(400).json({
        success: false,
        message: 'Invalid approveStatus. Allowed values: pending, approve, cancel',
      });
    }

    const targetUid = subscription.user?._id || subscription.user;
    const planDoc = await SubscriptionPlan.findById(subscription.plan);
    const durationDays = planDoc?.durationDays || (subscription.plan === 1 ? 365 : 30);

    if (targetApproveStatus === 'approve') {
      // Expire older active subscriptions for this user
      await Subscription.updateMany(
        { user: targetUid, status: 'active', _id: { $ne: subscription._id } },
        { status: 'expired' }
      );

      // Start plan validity from approval time
      const startDate = new Date();
      const endDate = new Date(startDate.getTime() + durationDays * 24 * 60 * 60 * 1000);

      subscription.approveStatus = 'approve';
      subscription.status = 'active';
      subscription.paymentStatus = 'completed';
      subscription.startDate = startDate;
      subscription.endDate = endDate;
      await subscription.save();

      if (targetUid) {
        await User.findByIdAndUpdate(targetUid, {
          planId: subscription.plan,
          currentPlan: subscription.planName,
          paymentStatus: 'completed',
        });
      }
    } else if (targetApproveStatus === 'cancel') {
      subscription.approveStatus = 'cancel';
      subscription.status = 'cancelled';
      subscription.paymentStatus = 'cancelled';
      await subscription.save();
    } else {
      subscription.approveStatus = 'pending';
      subscription.status = 'pending';
      await subscription.save();
    }

    const uSummary = buildUserSummary(subscription.user, targetUid);
    const now = new Date();
    const remainingDays =
      subscription.status === 'active'
        ? Math.max(0, Math.ceil((new Date(subscription.endDate) - now) / (1000 * 60 * 60 * 24)))
        : 0;

    res.status(200).json({
      success: true,
      message:
        targetApproveStatus === 'approve'
          ? `Subscription for ${subscription.planName} approved and activated for ${durationDays} days`
          : targetApproveStatus === 'cancel'
          ? `Subscription for ${subscription.planName} has been cancelled`
          : `Subscription for ${subscription.planName} set to pending`,
      data: {
        _id: subscription._id,
        planId: subscription.plan,
        planName: subscription.planName,
        price: subscription.price !== undefined ? subscription.price : subscription.amount,
        amount: subscription.amount,
        paymentMethod: subscription.paymentMethod,
        paymentStatus: subscription.paymentStatus,
        status: subscription.status,
        approveStatus: subscription.approveStatus,
        isActive: subscription.status === 'active',
        remainingDays,
        startDate: formatYMD(subscription.startDate),
        endDate: formatYMD(subscription.endDate),
        user: uSummary,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update subscription approval status',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Get all subscriptions across all vendors
// @route   GET /api/subscription/all
// @access  Private / Super Admin
const getAllSubscriptions = async (req, res) => {
  try {
    const { approveStatus, status, userId } = req.query;
    const filter = { _id: { $ne: 3 } };
    if (approveStatus) filter.approveStatus = String(approveStatus).trim().toLowerCase();
    if (status) filter.status = String(status).trim().toLowerCase();
    if (userId && !isNaN(Number(userId))) filter.user = Number(userId);

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);
    const now = new Date();

    const [result] = await Subscription.aggregate([
      { $match: filter },
      {
        $lookup: {
          from: User.collection.name,
          localField: 'user',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: '$user' },
      { $sort: { _id: -1 } },
      {
        $facet: {
          data: [
            { $skip: skip },
            { $limit: itemPerPage },
            {
              $project: {
                _id: 1,
                plan: 1,
                planName: 1,
                price: 1,
                amount: 1,
                paymentMethod: 1,
                paymentStatus: 1,
                status: 1,
                approveStatus: 1,
                startDate: 1,
                endDate: 1,
                user: {
                  _id: '$user._id',
                  ownerName: '$user.ownerName',
                  name: '$user.name',
                  profileImage: '$user.profileImage',
                },
              },
            },
          ],
          totalItems: [{ $count: 'count' }],
        },
      },
    ]);
    const subs = result?.data || [];
    const totalItems = result?.totalItems?.[0]?.count || 0;

    const formatted = subs.map((item) => {
      let st = item.status;
      if (st === 'active' && new Date(item.endDate) < now) st = 'expired';
      return {
        _id: item._id,
        planId: item.plan?._id || item.plan,
        planName: item.planName,
        price: Number(item.price !== undefined ? item.price : item.amount) || 0,
        amount: item.amount,
        paymentMethod: item.paymentMethod,
        paymentStatus: item.paymentStatus,
        status: st,
        approveStatus: item.approveStatus || 'pending',
        isActive: st === 'active',
        startDate: formatYMD(item.startDate),
        endDate: formatYMD(item.endDate),
        user: item.user
          ? {
              _id: item.user._id,
              ownerName: item.user.ownerName,
              name: item.user.name,
              profileImage: item.user.profileImage,
            }
          : null,
      };
    });

    res.status(200).json({
      success: true,
      ...formatPagination(totalItems, currentPage, itemPerPage),
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch subscriptions',
      error: error.message,
    });
  }
};

module.exports = {
  resolvePlan,
  getPlans,
  updatePlan,
  applyCoupon,
  getCoupons,
  createCoupon,
  getMySubscription,
  purchaseSubscription,
  getSubscriptionHistory,
  activateSubscription,
  getAllSubscriptions,
};
