const { SubscriptionPlan } = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const { Coupon } = require('../models/Coupon');
const User = require('../models/User');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');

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
 * Resolves current user ID from auth token or defaults to primary app user (yashranpura3@gmail.com)
 */
const resolveUserId = async (req) => {
  if (req.user && req.user._id) return req.user._id;
  const primary = await User.findOne({ email: 'yashranpura3@gmail.com' });
  if (primary) return primary._id;
  const anyUser = await User.findOne();
  return anyUser ? anyUser._id : null;
};

/**
 * Resolves a plan by numeric ID, string code, or name (with backward-compatible mappings)
 */
const resolvePlan = async (planIdentifier) => {
  if (!planIdentifier && planIdentifier !== 0) return null;

  // Make sure default 3 plans and coupons are in database
  await SubscriptionPlan.seedDefaultPlans();
  await Coupon.seedDefaultCoupons();

  // Try by numeric ID
  const numId = Number(planIdentifier);
  if (!isNaN(numId)) {
    const plan = await SubscriptionPlan.findById(numId);
    if (plan) return plan;
    // Fallback for legacy IDs > 3
    if (numId === 4 || numId === 5) {
      return await SubscriptionPlan.findById(3); // Map to Premium
    }
  }

  // Try by code or name
  if (typeof planIdentifier === 'string') {
    const trimmed = planIdentifier.trim().toLowerCase();

    // Map legacy names or codes to the 3 plans
    if (['free', 'free_trial', 'starter', 'starter free', 'trial', 'free trial'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'free' });
    }
    if (['pro', 'monthly', 'quarterly', 'pro ledger'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'pro' });
    }
    if (['premium', 'half_yearly', 'yearly', 'business elite', 'vip', 'lifetime vip'].includes(trimmed)) {
      return await SubscriptionPlan.findOne({ code: 'premium' });
    }

    const regex = new RegExp(`^${trimmed}$`, 'i');
    const plan = await SubscriptionPlan.findOne({
      $or: [{ code: regex }, { name: regex }],
    });
    if (plan) return plan;
  }

  return null;
};

// @desc    Get all 3 subscription plans (Free, Pro, Premium)
//          Supports dynamic discount percentage via query params:
//          ?discount=20 or ?discountPercentage=25 or ?coupon=ROJMEL20
// @route   GET /api/subscription/plans
// @access  Public / Protected
const getPlans = async (req, res) => {
  try {
    await SubscriptionPlan.seedDefaultPlans();
    await Coupon.seedDefaultCoupons();

    const { discount, discountPercentage, discountPercent, coupon, couponCode } = req.query;

    let appliedDiscountPct = null;
    let appliedCouponCode = null;

    // 1. Check if a coupon code was passed
    const rawCoupon = couponCode || coupon;
    let appliedCouponObj = null;
    if (rawCoupon && String(rawCoupon).trim() !== '') {
      const codeStr = String(rawCoupon).trim().toUpperCase();
      appliedCouponObj = await Coupon.findOne({ code: codeStr, isActive: true });
      if (appliedCouponObj) {
        appliedDiscountPct = appliedCouponObj.discountPercentage;
        appliedCouponCode = appliedCouponObj.code;
      }
    }

    // 2. Direct discount percentage query overrides or sets discount %
    const rawDiscount = discountPercentage ?? discountPercent ?? discount;
    if (rawDiscount !== undefined && rawDiscount !== null && rawDiscount !== '') {
      const parsedPct = parseFloat(rawDiscount);
      if (!isNaN(parsedPct) && parsedPct >= 0 && parsedPct <= 100) {
        appliedDiscountPct = parsedPct;
      }
    }

    const plans = await SubscriptionPlan.find({ isActive: true }).sort({ _id: 1 }).lean();

    // Calculate discounted amount dynamically
    const formattedPlans = plans.map((plan) => {
      const orig = Number(plan.originalAmount !== undefined ? plan.originalAmount : plan.amount) || 0;
      
      // Determine discount % to apply: query override or plan's own default discount
      let pct = appliedDiscountPct !== null ? appliedDiscountPct : (Number(plan.discountPercentage) || 0);
      let discAmt = plan.discountAmount !== undefined ? plan.discountAmount : Math.round((orig * pct) / 100);
      let finalAmt = plan.amount !== undefined ? plan.amount : Math.max(0, orig - discAmt);

      if (appliedCouponObj) {
        const cCode = appliedCouponObj.code;
        if (cCode === 'ROJMEL20' || appliedCouponObj.targetPlan === 'pro') {
          if (plan.code === 'pro' || plan._id === 2 || orig === 129) {
            discAmt = 30;
            finalAmt = 99;
            pct = 23;
          }
        } else if (cCode === 'SPECIAL30' || cCode === 'SPECIAL20' || appliedCouponObj.targetPlan === 'premium') {
          if (plan.code === 'premium' || plan._id === 3 || orig === 1299) {
            discAmt = 300;
            finalAmt = 999;
            pct = 23;
          }
        } else if (appliedCouponObj.discountAmount > 0) {
          discAmt = Math.min(orig, appliedCouponObj.discountAmount);
          finalAmt = Math.max(0, orig - discAmt);
          pct = appliedCouponObj.discountPercentage || Math.round((discAmt / orig) * 100);
        } else {
          discAmt = Math.round((orig * pct) / 100);
          finalAmt = Math.max(0, orig - discAmt);
        }
      } else if (appliedDiscountPct !== null) {
        discAmt = Math.round((orig * appliedDiscountPct) / 100);
        finalAmt = Math.max(0, orig - discAmt);
      }

      // Free plan always stays 0
      if (orig === 0 || plan.code === 'free') {
        pct = 0;
        discAmt = 0;
        finalAmt = 0;
      }

      return {
        _id: plan._id,
        name: plan.name,
        code: plan.code,
        originalAmount: orig,
        discountPercentage: pct,
        discountAmount: discAmt,
        amount: finalAmt,
        price: finalAmt,
        duration: plan.duration,
        durationDays: plan.durationDays,
        billingCycle: plan.billingCycle,
        badge: plan.badge,
        isPopular: plan.isPopular,
        couponCode: appliedCouponCode || plan.couponCode || '',
        description: plan.description,
        features: plan.features,
        isActive: plan.isActive,
      };
    });

    const response = {
      success: true,
      count: formattedPlans.length,
      data: formattedPlans,
    };

    if (appliedDiscountPct !== null) {
      response.discountPercentageApplied = appliedDiscountPct;
    }
    if (appliedCouponCode) {
      response.couponApplied = appliedCouponCode;
    }

    res.status(200).json(response);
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
      originalAmount,
      discountPercentage,
      duration,
      durationDays,
      badge,
      isPopular,
      couponCode,
      description,
      features,
      isActive,
    } = req.body;

    if (name) plan.name = name;
    if (originalAmount !== undefined) plan.originalAmount = Number(originalAmount);
    if (discountPercentage !== undefined) plan.discountPercentage = Number(discountPercentage);
    if (duration) plan.duration = duration;
    if (durationDays !== undefined) plan.durationDays = Number(durationDays);
    if (badge !== undefined) plan.badge = badge;
    if (isPopular !== undefined) plan.isPopular = isPopular;
    if (couponCode !== undefined) plan.couponCode = couponCode;
    if (description !== undefined) plan.description = description;
    if (features) plan.features = features;
    if (isActive !== undefined) plan.isActive = isActive;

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
    } else if (codeStr === 'ROJMEL20' || foundCoupon.targetPlan === 'pro') {
      // Pro plan coupon: Pro price becomes 99 (Original 129 - 30 discount)
      discAmt = 30;
      finalAmt = 99;
      pct = 23;
    } else if (codeStr === 'SPECIAL99') {
      // Special ₹99 yearly coupon if applied
      discAmt = 1200;
      finalAmt = 99;
      pct = 92;
    } else if (codeStr === 'SPECIAL30' || codeStr === 'SPECIAL20' || foundCoupon.targetPlan === 'premium') {
      // Premium plan coupon: Premium price becomes 999 (Original 1299 - 300 discount)
      discAmt = 300;
      finalAmt = 999;
      pct = 23;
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

    const now = new Date();

    // 1. Find active subscription that has not expired
    let activeSub = await Subscription.findOne({
      user: userId,
      status: 'active',
      endDate: { $gte: now },
    }).sort({ endDate: -1 });

    // 2. If no active sub found, check if user ever had any subscription
    if (!activeSub) {
      const existingCount = await Subscription.countDocuments({ user: userId });

      // If user is new / has never had any subscription, grant the 7-day Free Plan
      if (existingCount === 0) {
        await SubscriptionPlan.seedDefaultPlans();
        const freePlan = (await SubscriptionPlan.findOne({ code: 'free' })) || {
          _id: 1,
          name: 'Free',
          amount: 0,
          originalAmount: 0,
          durationDays: 7,
        };

        const startDate = new Date();
        const endDate = new Date(startDate.getTime() + 7 * 24 * 60 * 60 * 1000);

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
          paymentStatus: 'not_required',
          status: 'active',
          startDate,
          endDate,
          notes: 'Automatic 7-day Free access for new user',
        });
      } else {
        // Return latest expired or pending subscription
        const latestSub = await Subscription.findOne({ user: userId }).sort({ _id: -1 });
        if (latestSub) {
          const subObj = latestSub.toJSON();
          return res.status(200).json({
            success: true,
            data: {
              _id: latestSub._id,
              planId: latestSub.plan,
              planName: subObj.planName,
              originalAmount: latestSub.originalAmount || subObj.amount,
              discountPercentage: latestSub.discountPercentage || 0,
              discountAmount: latestSub.discountAmount || 0,
              amount: subObj.amount,
              couponCode: latestSub.couponCode || '',
              paymentMethod: subObj.paymentMethod,
              paymentStatus: subObj.paymentStatus,
              status: subObj.status,
              startDate: subObj.startDate,
              endDate: subObj.endDate,
              remainingDays: 0,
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

    res.status(200).json({
      success: true,
      data: {
        _id: activeSub._id,
        planId: activeSub.plan,
        planName: subObj.planName,
        originalAmount: activeSub.originalAmount !== undefined ? activeSub.originalAmount : subObj.amount,
        discountPercentage: activeSub.discountPercentage || 0,
        discountAmount: activeSub.discountAmount || 0,
        amount: subObj.amount,
        couponCode: activeSub.couponCode || '',
        paymentMethod: subObj.paymentMethod,
        paymentStatus: subObj.paymentStatus,
        status: subObj.status,
        startDate: subObj.startDate,
        endDate: subObj.endDate,
        remainingDays,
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

// @desc    Purchase a subscription plan (with optional couponCode or discountPercentage)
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

    const {
      planId,
      plan_id,
      planName,
      paymentMethod = 'cash',
      couponCode,
      coupon,
      discountPercentage,
      discount,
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
    const durationDays = plan.durationDays || 365;
    const startDate = now;
    const endDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    // Calculate pricing with coupon or discount
    const orig = Number(plan.originalAmount !== undefined ? plan.originalAmount : plan.amount) || 0;
    let appliedPct = Number(plan.discountPercentage) || 0;
    let appliedCode = plan.couponCode || '';
    let discAmt = 0;
    let finalAmount = orig;

    // Check if user passed a coupon code
    const inputCoupon = couponCode || coupon;
    if (inputCoupon && String(inputCoupon).trim() !== '') {
      const codeUpper = String(inputCoupon).trim().toUpperCase();
      const foundCoupon = await Coupon.findOne({ code: codeUpper, isActive: true });
      if (foundCoupon) {
        appliedCode = foundCoupon.code;
        if (codeUpper === 'ROJMEL20' || foundCoupon.targetPlan === 'pro') {
          discAmt = 30;
          finalAmount = 99;
          appliedPct = 23;
        } else if (codeUpper === 'SPECIAL99') {
          discAmt = 1200;
          finalAmount = 99;
          appliedPct = 92;
        } else if (codeUpper === 'SPECIAL30' || codeUpper === 'SPECIAL20' || foundCoupon.targetPlan === 'premium') {
          discAmt = 300;
          finalAmount = 999;
          appliedPct = 23;
        } else if (foundCoupon.discountAmount && foundCoupon.discountAmount > 0) {
          discAmt = Math.min(orig, foundCoupon.discountAmount);
          finalAmount = Math.max(0, orig - discAmt);
          appliedPct = foundCoupon.discountPercentage || Math.round((discAmt / orig) * 100);
        } else {
          appliedPct = foundCoupon.discountPercentage;
          discAmt = Math.round((orig * appliedPct) / 100);
          finalAmount = Math.max(0, orig - discAmt);
        }
      } else {
        return res.status(400).json({
          success: false,
          message: `Invalid or expired coupon code: ${inputCoupon}`,
        });
      }
    } else if (inputDisc !== undefined && inputDisc !== null && inputDisc !== '') {
      // Direct discount % in purchase body overrides
      const parsed = parseFloat(inputDisc);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
        appliedPct = parsed;
        discAmt = Math.round((orig * appliedPct) / 100);
        finalAmount = Math.max(0, orig - discAmt);
      }
    } else {
      discAmt = plan.discountAmount !== undefined ? plan.discountAmount : Math.round((orig * appliedPct) / 100);
      finalAmount = plan.amount !== undefined ? plan.amount : Math.max(0, orig - discAmt);
    }

    // Free plan always stays 0
    if (orig === 0 || plan.code === 'free') {
      appliedPct = 0;
      discAmt = 0;
      finalAmount = 0;
    }

    let status = 'pending';
    let paymentStatus = 'pending';

    // If Free plan
    if (finalAmount === 0 || plan.code === 'free') {
      const alreadyUsed = await Subscription.findOne({
        user: userId,
        plan: plan._id,
      });
      if (alreadyUsed) {
        return res.status(400).json({
          success: false,
          message: 'You have already used your Free plan. Please choose Pro or Premium.',
        });
      }
      status = 'active';
      paymentStatus = 'not_required';
    } else if (autoActivate === true || autoActivate === 'true') {
      status = 'active';
      paymentStatus = 'paid';
    }

    // If active, expire older active subscriptions
    if (status === 'active') {
      await Subscription.updateMany(
        { user: userId, status: 'active' },
        { status: 'expired' }
      );
    }

    const subscription = await Subscription.create({
      user: userId,
      plan: plan._id,
      planName: plan.name,
      originalAmount: orig,
      discountPercentage: appliedPct,
      discountAmount: discAmt,
      couponCode: appliedCode,
      amount: finalAmount,
      paymentMethod: method,
      paymentStatus,
      status,
      startDate,
      endDate,
      notes: typeof notes === 'string' ? notes.trim() : `Purchase request for ${plan.name} plan via ${method}`,
    });

    res.status(201).json({
      success: true,
      message: 'Subscription request submitted successfully',
      data: {
        _id: subscription._id,
        planId: plan._id,
        planName: plan.name,
        originalAmount: orig,
        discountPercentage: appliedPct,
        discountAmount: discAmt,
        amount: finalAmount,
        couponCode: appliedCode || undefined,
        paymentMethod: method,
        paymentStatus,
        status,
        startDate: formatYMD(startDate),
        endDate: formatYMD(endDate),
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

    const now = new Date();
    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const [history, totalItems] = await Promise.all([
      Subscription.find({ user: userId })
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
      return {
        _id: item._id,
        planId: item.plan ? (item.plan._id || item.plan) : undefined,
        planName: item.planName,
        originalAmount: item.originalAmount !== undefined ? item.originalAmount : item.amount,
        discountPercentage: item.discountPercentage || 0,
        discountAmount: item.discountAmount || 0,
        amount: item.amount,
        couponCode: item.couponCode || '',
        paymentMethod: item.paymentMethod,
        paymentStatus: item.paymentStatus,
        status: st,
        startDate: formatYMD(item.startDate),
        endDate: formatYMD(item.endDate),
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

// @desc    Admin: Approve / Activate pending subscription
// @route   PATCH /api/subscription/activate/:id
// @access  Protected / Admin
const activateSubscription = async (req, res) => {
  try {
    const subId = Number(req.params.id);
    if (isNaN(subId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid subscription ID',
      });
    }

    const subscription = await Subscription.findById(subId);
    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: 'Subscription record not found',
      });
    }

    // Expire older active subscriptions for this user
    await Subscription.updateMany(
      { user: subscription.user, status: 'active', _id: { $ne: subscription._id } },
      { status: 'expired' }
    );

    subscription.status = 'active';
    subscription.paymentStatus = 'paid';
    await subscription.save();

    res.status(200).json({
      success: true,
      message: `Subscription for ${subscription.planName} has been activated successfully`,
      data: subscription,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to activate subscription',
      error: error.message,
    });
  }
};

module.exports = {
  getPlans,
  updatePlan,
  applyCoupon,
  getCoupons,
  createCoupon,
  getMySubscription,
  purchaseSubscription,
  getSubscriptionHistory,
  activateSubscription,
};
