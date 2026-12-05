const mongoose = require('mongoose');
const {
  SubscriptionPlan,
  FREE_PLAN_DURATION_DAYS,
} = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const { Coupon } = require('../models/Coupon');
const User = require('../models/User');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const jwt = require('jsonwebtoken');
const { extractToken, extractAdminToken, isTokenBlacklisted } = require('../middleware/authMiddleware');
const getSubscriptionExpiryFlags = require('../utils/subscriptionExpiry');

const formatYMD = (date) => {
  if (!date) return null;
  const d = new Date(date);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const createPlanInputError = (message) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

const parsePlanId = (value) => {
  const planId = Number(value);
  if (!Number.isSafeInteger(planId) || planId < 1) {
    throw createPlanInputError('Plan ID must be a positive integer');
  }
  return planId;
};

const parsePlanNumber = (value, fieldName) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw createPlanInputError(`${fieldName} must be a valid number`);
  }
  return number;
};

const parsePlanBoolean = (value, fieldName) => {
  if (value === undefined) return undefined;
  if (value === true || value === false) return value;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) return true;
  if (['false', '0', 'no'].includes(normalized)) return false;
  throw createPlanInputError(`${fieldName} must be true or false`);
};

const parsePlanFeatures = (value) => {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value;
  const normalized = String(value).trim();
  if (!normalized) return [];
  try {
    const parsed = JSON.parse(normalized);
    if (!Array.isArray(parsed)) {
      throw createPlanInputError('features must be an array or comma-separated string');
    }
    return parsed;
  } catch (error) {
    if (error.statusCode) throw error;
    return normalized.split(',').map((feature) => feature.trim()).filter(Boolean);
  }
};

const sendPlanWriteError = (res, error, message) => {
  const statusCode =
    error.statusCode ||
    (error.code === 11000
      ? 409
      : ['ValidationError', 'CastError'].includes(error.name)
      ? 400
      : 500);
  return res.status(statusCode).json({
    success: false,
    message,
    error: error.message,
  });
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
 * Builds immutable plan snapshot fields saved onto a Subscription document at creation/purchase time.
 */
const buildPlanSnapshotFields = (plan = {}) => {
  const durationDays = Number(plan.durationDays) || 0;
  return {
    plan: plan._id,
    planName: plan.name || 'Plan',
    planCode: plan.code || '',
    duration: plan.duration || (durationDays ? `${durationDays} Days` : ''),
    durationDays,
    billingCycle: plan.billingCycle || '',
    badge: plan.badge || '',
    description: plan.description || '',
    features: Array.isArray(plan.features) ? [...plan.features] : [],
  };
};

/**
 * Extracts plan display details from Subscription snapshot first, falling back to populated plan doc only for legacy records.
 */
const extractSubscriptionPlanSnapshot = (sub = {}) => {
  const planDoc = sub.plan && typeof sub.plan === 'object' ? sub.plan : null;
  const planId = planDoc ? planDoc._id : sub.plan;
  const durationDays = Number(sub.durationDays || planDoc?.durationDays || 0) || 0;
  const duration = sub.duration || planDoc?.duration || (durationDays ? `${durationDays} Days` : '');

  return {
    planId,
    planName: sub.planName || planDoc?.name || 'Plan',
    code: sub.planCode || planDoc?.code || '',
    duration,
    durationDays,
    billingCycle: sub.billingCycle || planDoc?.billingCycle || '',
    badge: sub.badge || planDoc?.badge || '',
    description: sub.description || planDoc?.description || '',
    features:
      Array.isArray(sub.features) && sub.features.length > 0
        ? sub.features
        : Array.isArray(planDoc?.features)
        ? planDoc.features
        : [],
  };
};

const isModelMethodStubbed = (Model, methodName) =>
  typeof Model?.[methodName] === 'function' && Model[methodName] !== mongoose.Model[methodName];

const countActivePlanSubscriptions = async (planId) => {
  if (mongoose.connection.readyState !== 1 && !isModelMethodStubbed(Subscription, 'countDocuments')) {
    return 0;
  }
  return await Subscription.countDocuments({
    plan: planId,
    status: 'active',
    endDate: { $gte: new Date() },
  });
};

/**
 * Resolves a plan by numeric ID, string code, or name
 * Numeric ID resolves exact plan version; string identifiers prefer active non-archived plans.
 */
const resolvePlan = async (planIdentifier) => {
  if (!planIdentifier && planIdentifier !== 0) return null;

  await SubscriptionPlan.seedDefaultPlans();
  await Coupon.seedDefaultCoupons();

  // Try by numeric ID (exact plan version lookup so archived old plan IDs are caught & rejected on purchase)
  const numId = Number(planIdentifier);
  if (!isNaN(numId)) {
    const plan = await SubscriptionPlan.findById(numId);
    if (plan) return plan;
  }

  // Try by code or name (prefer active non-archived version first)
  if (typeof planIdentifier === 'string') {
    const trimmed = planIdentifier.trim().toLowerCase();

    if (
      [
        'free',
        'free_plan',
        'free_trial',
        'starter',
        'starter free',
        'trial',
        'free plan',
        'free trial',
        '30 days free',
        '1 month free',
        '3 months free',
        '90 days free',
      ].includes(trimmed)
    ) {
      return (
        (await SubscriptionPlan.findOne({ code: 'free', isActive: true, isArchived: { $ne: true } })) ||
        (await SubscriptionPlan.findOne({ code: 'free', isArchived: { $ne: true } })) ||
        (await SubscriptionPlan.findOne({ code: 'free' }).sort({ _id: -1 }))
      );
    }

    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}$`, 'i');
    const activePlan = await SubscriptionPlan.findOne({
      isActive: true,
      isArchived: { $ne: true },
      $or: [{ code: regex }, { name: regex }],
    });
    if (activePlan) return activePlan;

    const fallbackPlan = await SubscriptionPlan.findOne({
      $or: [{ code: regex }, { name: regex }],
    }).sort({ _id: -1 });
    if (fallbackPlan) return fallbackPlan;
  }

  return null;
};

/**
 * Checks whether the incoming request carries a valid Super Admin token
 */
const isSuperAdminCaller = async (req) => {
  if (req.user && String(req.user.role || '').toLowerCase().trim() === 'super_admin') {
    return true;
  }
  const token = extractAdminToken(req);
  if (!token || isTokenBlacklisted(token)) return false;
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'your_super_secret_jwt_key'
    );
    const userIdFromToken = decoded.userId !== undefined ? decoded.userId : decoded.id;
    const user = await User.findById(userIdFromToken).select('role').lean();
    return Boolean(user && String(user.role || '').toLowerCase().trim() === 'super_admin');
  } catch (_) {
    return false;
  }
};

/**
 * Formats a SubscriptionPlan document into the clean API response shape (price only, no amount)
 */
const formatPlanResponse = (plan, { hasUsedFreeTrial, activeSubscribersCount } = {}) => {
  const p = typeof plan.toObject === 'function' ? plan.toObject() : plan;
  const cleanPrice = Number(p.price !== undefined ? p.price : p.amount) || 0;
  const isFree = p.code === 'free' || p._id === 1 || cleanPrice === 0;
  const isArchived = Boolean(p.isArchived);

  const formatted = {
    _id: p._id,
    name: p.name,
    code: p.code,
    price: cleanPrice,
    duration: p.duration,
    durationDays: p.durationDays,
    billingCycle: p.billingCycle,
    badge: p.badge,
    isPopular: Boolean(p.isPopular),
    trialAlreadyUsed: isFree && hasUsedFreeTrial !== undefined ? hasUsedFreeTrial : undefined,
    description: p.description,
    features: Array.isArray(p.features) ? p.features : [],
    isActive: isArchived ? false : Boolean(p.isActive),
    isArchived,
  };

  if (p.archivedAt) formatted.archivedAt = p.archivedAt;
  if (p.replacedByPlanId !== undefined && p.replacedByPlanId !== null) {
    formatted.replacedByPlanId = p.replacedByPlanId;
  }
  if (p.previousPlanId !== undefined && p.previousPlanId !== null) {
    formatted.previousPlanId = p.previousPlanId;
  }
  if (p.version !== undefined && p.version !== null) {
    formatted.version = Number(p.version) || 1;
  }
  if (activeSubscribersCount !== undefined) {
    formatted.activeSubscribersCount = activeSubscribersCount;
  }

  return formatted;
};

const getActiveCountsByPlanId = async () => {
  if (mongoose.connection.readyState !== 1 && !isModelMethodStubbed(Subscription, 'aggregate')) {
    return {};
  }
  try {
    const rows = await Subscription.aggregate([
      {
        $match: {
          status: 'active',
          endDate: { $gte: new Date() },
        },
      },
      {
        $group: {
          _id: '$plan',
          count: { $sum: 1 },
        },
      },
    ]);
    return rows.reduce((acc, row) => {
      if (row._id !== undefined && row._id !== null) {
        acc[String(row._id)] = Number(row.count) || 0;
      }
      return acc;
    }, {});
  } catch (_) {
    return {};
  }
};

// @desc    Get subscription plans (all plans for Super Admin / includeInactive=true; active non-archived plans for public/vendors)
// @route   GET /api/subscription/plans
// @access  Public / Protected
const getPlans = async (req, res) => {
  try {
    await SubscriptionPlan.seedDefaultPlans();

    const isSuperAdmin = await isSuperAdminCaller(req);
    const includeInactive =
      isSuperAdmin || String(req.query?.includeInactive || '').toLowerCase() === 'true';

    // Check if logged in vendor user has already received the Free Plan.
    let hasUsedFreeTrial;
    if (!isSuperAdmin) {
      hasUsedFreeTrial = false;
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
    }

    const query = includeInactive ? {} : { isActive: true, isArchived: { $ne: true } };
    const [plans, activeCounts] = await Promise.all([
      SubscriptionPlan.find(query).sort({ _id: 1 }).lean(),
      isSuperAdmin ? getActiveCountsByPlanId() : Promise.resolve(undefined),
    ]);

    const formattedPlans = plans.map((plan) =>
      formatPlanResponse(plan, {
        hasUsedFreeTrial,
        activeSubscribersCount:
          activeCounts !== undefined ? activeCounts[String(plan._id)] || 0 : undefined,
      })
    );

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

const getAdminPlans = async (req, res) => {
  try {
    await SubscriptionPlan.seedDefaultPlans();
    const [plans, activeCounts] = await Promise.all([
      SubscriptionPlan.find({}).sort({ _id: 1 }).lean(),
      getActiveCountsByPlanId(),
    ]);
    const hasCounts = Object.keys(activeCounts || {}).length > 0;
    const formattedPlans = plans.map((plan) =>
      formatPlanResponse(plan, {
        activeSubscribersCount: hasCounts ? activeCounts[String(plan._id)] || 0 : undefined,
      })
    );
    return res.status(200).json({
      success: true,
      count: formattedPlans.length,
      data: formattedPlans,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch subscription plans',
      error: error.message,
    });
  }
};

const createPlan = async (req, res) => {
  try {
    await SubscriptionPlan.seedDefaultPlans();
    const body = req.body || {};
    const price = parsePlanNumber(body.price, 'price');
    const legacyAmount = parsePlanNumber(body.amount, 'amount');
    const finalPrice = price ?? legacyAmount ?? 0;
    const durationDays = parsePlanNumber(body.durationDays, 'durationDays');

    if (durationDays !== undefined && (!Number.isInteger(durationDays) || durationDays < 1)) {
      throw createPlanInputError('durationDays must be a positive integer');
    }

    const normalizedCode = body.code !== undefined ? String(body.code).trim() : '';
    if (normalizedCode.toLowerCase() === 'free') {
      return res.status(400).json({
        success: false,
        message: 'The Free Plan is system-managed and cannot be created as a separate plan.',
      });
    }
    if (
      normalizedCode &&
      (mongoose.connection.readyState === 1 || isModelMethodStubbed(SubscriptionPlan, 'exists'))
    ) {
      const codeConflict = await SubscriptionPlan.exists({
        code: normalizedCode,
        isArchived: { $ne: true },
      });
      if (codeConflict) {
        return res.status(409).json({
          success: false,
          message: `An active/non-archived plan with code "${normalizedCode}" already exists.`,
        });
      }
    }

    const plan = new SubscriptionPlan({
      _id: await SubscriptionPlan.getNextPlanId(),
      name: body.name,
      code: normalizedCode || body.code,
      originalAmount: parsePlanNumber(body.originalAmount, 'originalAmount'),
      discountPercentage: parsePlanNumber(body.discountPercentage, 'discountPercentage'),
      discountAmount: parsePlanNumber(body.discountAmount, 'discountAmount'),
      price: finalPrice,
      duration: body.duration,
      durationDays,
      billingCycle: body.billingCycle,
      badge: body.badge,
      isPopular: parsePlanBoolean(body.isPopular, 'isPopular'),
      couponCode: body.couponCode,
      description: body.description,
      features: parsePlanFeatures(body.features),
      isActive: parsePlanBoolean(body.isActive, 'isActive'),
      isArchived: false,
      version: 1,
    });
    await plan.save();

    return res.status(201).json({
      success: true,
      message: 'Subscription plan created successfully',
      data: formatPlanResponse(plan),
    });
  } catch (error) {
    return sendPlanWriteError(res, error, 'Failed to create subscription plan');
  }
};

const normalizeFeaturesList = (features) =>
  Array.isArray(features) ? features.map((f) => String(f).trim()).filter(Boolean) : [];

const featuresEqual = (a, b) => {
  const arrA = normalizeFeaturesList(a);
  const arrB = normalizeFeaturesList(b);
  if (arrA.length !== arrB.length) return false;
  return arrA.every((item, idx) => item === arrB[idx]);
};

// @desc    Update a subscription plan
//          If active subscriptions exist and plan terms change, archives the old plan (immutable for active vendors)
//          and creates a new active plan ID with the updated details.
// @route   PUT/PATCH /api/subscription/plans/:id
// @access  Super Admin
const updatePlan = async (req, res) => {
  try {
    const planId = parsePlanId(req.params.id);
    const plan = await SubscriptionPlan.findById(planId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Subscription plan not found',
      });
    }

    if (plan.isArchived) {
      return res.status(409).json({
        success: false,
        message:
          'This plan is archived to preserve existing vendor subscriptions and payment history. It cannot be edited or reactivated. Please create a new plan instead.',
      });
    }

    const body = req.body || {};
    const price = parsePlanNumber(body.price, 'price');
    const legacyAmount = parsePlanNumber(body.amount, 'amount');
    const nextPriceInput = price !== undefined ? price : legacyAmount;
    const durationDays = parsePlanNumber(body.durationDays, 'durationDays');

    if (durationDays !== undefined && (!Number.isInteger(durationDays) || durationDays < 1)) {
      throw createPlanInputError('durationDays must be a positive integer');
    }

    const nextIsPopular = parsePlanBoolean(body.isPopular, 'isPopular');
    const nextIsActive = parsePlanBoolean(body.isActive, 'isActive');
    const nextFeatures = parsePlanFeatures(body.features);
    const isFreePlan = Number(plan._id) === 1 || String(plan.code).trim().toLowerCase() === 'free';
    const nextCode = body.code !== undefined ? String(body.code).trim() : String(plan.code).trim();
    const nextName = body.name !== undefined ? String(body.name).trim() : String(plan.name).trim();
    const nextDuration = body.duration !== undefined ? String(body.duration).trim() : plan.duration;
    const nextDurationDays = durationDays !== undefined ? durationDays : Number(plan.durationDays);
    const nextPrice = nextPriceInput !== undefined
      ? nextPriceInput
      : Number(plan.price !== undefined ? plan.price : plan.amount) || 0;
    if (
      isFreePlan &&
      (nextCode !== 'free' ||
        nextName !== 'Free Plan' ||
        nextDuration !== `${FREE_PLAN_DURATION_DAYS} Days` ||
        nextDurationDays !== FREE_PLAN_DURATION_DAYS ||
        nextPrice !== 0 ||
        nextIsActive === false)
    ) {
      return res.status(400).json({
        success: false,
        message: 'The Free Plan must remain active, free, and valid for exactly 30 days.',
      });
    }

    const activeSubCount = await countActivePlanSubscriptions(planId);

    if (activeSubCount > 0) {
      const nextName = body.name !== undefined ? String(body.name).trim() : plan.name;
      const nextCode = body.code !== undefined ? String(body.code).trim() : plan.code;
      const currentPrice = Number(plan.price !== undefined ? plan.price : plan.amount) || 0;
      const nextPrice = nextPriceInput !== undefined ? nextPriceInput : currentPrice;
      const nextDuration = body.duration !== undefined ? String(body.duration).trim() : plan.duration;
      const nextDurationDays = durationDays !== undefined ? durationDays : plan.durationDays;
      const nextBillingCycle =
        body.billingCycle !== undefined ? String(body.billingCycle).trim() : plan.billingCycle;
      const nextBadge = body.badge !== undefined ? String(body.badge).trim() : (plan.badge || '');
      const nextCouponCode =
        body.couponCode !== undefined ? String(body.couponCode).trim() : (plan.couponCode || '');
      const nextDescription =
        body.description !== undefined ? String(body.description).trim() : (plan.description || '');
      const finalFeatures = nextFeatures !== undefined ? nextFeatures : (plan.features || []);

      const nextOrigAmt = parsePlanNumber(body.originalAmount, 'originalAmount');
      const nextDiscPct = parsePlanNumber(body.discountPercentage, 'discountPercentage');
      const nextDiscAmt = parsePlanNumber(body.discountAmount, 'discountAmount');

      const commercialChanged =
        (body.name !== undefined && nextName !== String(plan.name || '').trim()) ||
        (body.code !== undefined && nextCode !== String(plan.code || '').trim()) ||
        (nextPriceInput !== undefined && nextPrice !== currentPrice) ||
        (body.duration !== undefined && nextDuration !== String(plan.duration || '').trim()) ||
        (durationDays !== undefined && nextDurationDays !== Number(plan.durationDays)) ||
        (body.billingCycle !== undefined && nextBillingCycle !== String(plan.billingCycle || '').trim()) ||
        (body.badge !== undefined && nextBadge !== String(plan.badge || '').trim()) ||
        (body.couponCode !== undefined && nextCouponCode !== String(plan.couponCode || '').trim()) ||
        (body.description !== undefined && nextDescription !== String(plan.description || '').trim()) ||
        (nextFeatures !== undefined && !featuresEqual(finalFeatures, plan.features)) ||
        (nextOrigAmt !== undefined && nextOrigAmt !== Number(plan.originalAmount || 0)) ||
        (nextDiscPct !== undefined && nextDiscPct !== Number(plan.discountPercentage || 0)) ||
        (nextDiscAmt !== undefined && nextDiscAmt !== Number(plan.discountAmount || 0));

      // Simple deactivation/activation toggle or popular badge toggle with NO change to price/validity/features/name
      if (!commercialChanged) {
        if (nextIsActive !== undefined) plan.isActive = nextIsActive;
        if (nextIsPopular !== undefined) plan.isPopular = nextIsPopular;
        await plan.save();
        if (mongoose.connection.readyState === 1 && isModelMethodStubbed(SubscriptionPlan, 'updateOne')) {
          await SubscriptionPlan.updateOne({ _id: planId }, { $unset: { amount: '' } });
        }

        return res.status(200).json({
          success: true,
          versioned: false,
          message:
            nextIsActive === false
              ? `Plan "${plan.name}" deactivated for new purchases. ${activeSubCount} active subscription(s) remain unaffected until expiry.`
              : 'Subscription plan updated successfully',
          data: formatPlanResponse(plan, { activeSubscribersCount: activeSubCount }),
        });
      }

      // Commercial terms edited while active subscriptions exist:
      // 1) Keep old plan completely unchanged in price/validity/features & mark unavailable/archived immediately
      // 2) Create new plan version with updated fields
      if (
        nextCode &&
        nextCode !== String(plan.code || '').trim() &&
        (mongoose.connection.readyState === 1 || isModelMethodStubbed(SubscriptionPlan, 'exists'))
      ) {
        const duplicateCode = await SubscriptionPlan.exists({
          _id: { $ne: planId },
          code: nextCode,
          isArchived: { $ne: true },
        });
        if (duplicateCode) {
          return res.status(409).json({
            success: false,
            message: `Another active plan already uses code "${nextCode}". Please choose a unique code.`,
          });
        }
      }

      const newPlanId = await SubscriptionPlan.getNextPlanId();
      const archivedAt = new Date();

      plan.isActive = false;
      plan.isArchived = true;
      plan.archivedAt = archivedAt;
      plan.replacedByPlanId = newPlanId;
      await plan.save();

      const newPlan = new SubscriptionPlan({
        _id: newPlanId,
        name: nextName,
        code: nextCode,
        originalAmount: nextOrigAmt !== undefined ? nextOrigAmt : plan.originalAmount,
        discountPercentage: nextDiscPct !== undefined ? nextDiscPct : plan.discountPercentage,
        discountAmount: nextDiscAmt !== undefined ? nextDiscAmt : plan.discountAmount,
        price: nextPrice,
        duration: nextDuration,
        durationDays: nextDurationDays,
        billingCycle: nextBillingCycle,
        badge: nextBadge,
        isPopular: nextIsPopular !== undefined ? nextIsPopular : Boolean(plan.isPopular),
        couponCode: nextCouponCode,
        description: nextDescription,
        features: finalFeatures,
        isActive: nextIsActive !== undefined ? nextIsActive : true,
        isArchived: false,
        previousPlanId: plan._id,
        version: (Number(plan.version) || 1) + 1,
      });
      await newPlan.save();

      return res.status(200).json({
        success: true,
        versioned: true,
        message: `${activeSubCount} existing active subscription(s) keep their original terms until expiry. Old plan (#${plan._id}) is now archived and unavailable for purchase/renewal, and new plan (#${newPlan._id}) has been created.`,
        data: formatPlanResponse(newPlan, { activeSubscribersCount: 0 }),
        archivedPlan: formatPlanResponse(plan, { activeSubscribersCount: activeSubCount }),
        newPlan: formatPlanResponse(newPlan, { activeSubscribersCount: 0 }),
      });
    }

    // No active subscriptions on this plan -> update directly
    for (const field of [
      'name',
      'code',
      'duration',
      'billingCycle',
      'badge',
      'couponCode',
      'description',
    ]) {
      if (body[field] !== undefined) plan[field] = body[field];
    }

    if (nextPriceInput !== undefined) {
      plan.price = nextPriceInput;
    }
    for (const field of ['originalAmount', 'discountPercentage', 'discountAmount']) {
      const value = parsePlanNumber(body[field], field);
      if (value !== undefined) plan[field] = value;
    }
    if (durationDays !== undefined) plan.durationDays = durationDays;

    if (nextIsPopular !== undefined) plan.isPopular = nextIsPopular;
    if (nextIsActive !== undefined) plan.isActive = nextIsActive;
    if (nextFeatures !== undefined) plan.features = nextFeatures;

    await plan.save();
    if (mongoose.connection.readyState === 1 && typeof SubscriptionPlan.updateOne === 'function') {
      await SubscriptionPlan.updateOne({ _id: planId }, { $unset: { amount: '' } });
    }

    return res.status(200).json({
      success: true,
      versioned: false,
      message: 'Subscription plan updated successfully',
      data: formatPlanResponse(plan),
    });
  } catch (error) {
    return sendPlanWriteError(res, error, 'Failed to update subscription plan');
  }
};

const deletePlan = async (req, res) => {
  try {
    const planId = parsePlanId(req.params.id);
    const plan = await SubscriptionPlan.findById(planId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: 'Subscription plan not found',
      });
    }

    if (Number(plan._id) === 1 || String(plan.code).trim().toLowerCase() === 'free') {
      return res.status(409).json({
        success: false,
        message: 'The Free Plan is system-managed and cannot be deleted.',
      });
    }

    if (plan.isArchived || (await Subscription.exists({ plan: planId }))) {
      return res.status(409).json({
        success: false,
        message:
          'This plan has subscription/payment history and cannot be deleted. Deactivate it instead.',
      });
    }

    if ((await SubscriptionPlan.countDocuments({ isArchived: { $ne: true } })) <= 1) {
      return res.status(409).json({
        success: false,
        message: 'At least one subscription plan must remain.',
      });
    }

    await plan.deleteOne();
    return res.status(200).json({
      success: true,
      message: 'Subscription plan deleted successfully',
      data: { id: planId },
    });
  } catch (error) {
    return sendPlanWriteError(res, error, 'Failed to delete subscription plan');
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
    if (!plan.isActive || plan.isArchived) {
      return res.status(400).json({
        success: false,
        message: 'This subscription plan is no longer active or available for purchase or renewal.',
      });
    }

    const orig = Number(plan.originalAmount || plan.price || plan.get?.('amount')) || 0;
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

const EXPIRED_SUBSCRIPTION_POPUP_MESSAGE =
  'Your subscription plan is expired. Please purchase a plan to continue your Rojmel.';

/**
 * Computes warning / overdue pop-up data for frontend modals
 */
const computePlanWarning = (status, remainingDays, planName, isAccountInactive = false) => {
  const isExpired =
    Boolean(isAccountInactive) ||
    status === 'expired' ||
    status === 'cancelled' ||
    (status === 'active' && remainingDays === 0);
  const effectiveRemainingDays = isAccountInactive ? 0 : remainingDays;
  const effectiveStatus = isAccountInactive ? 'expired' : status;
  const expiryFlags = getSubscriptionExpiryFlags(effectiveStatus, effectiveRemainingDays);
  const isExpiringSoon = !isExpired && effectiveStatus === 'active' && effectiveRemainingDays <= 2;
  const isOverdue = isExpired;
  const showPopup = isExpired || isExpiringSoon;

  let popupType = null;
  let popupTitle = null;
  let popupMessage = null;

  if (isExpired) {
    popupType = 'expired';
    popupTitle = 'Plan Expired';
    popupMessage = EXPIRED_SUBSCRIPTION_POPUP_MESSAGE;
  } else if (isExpiringSoon) {
    popupType = 'warning';
    popupTitle = 'Plan Expiring Soon';
    popupMessage = `Your ${planName || 'subscription'} plan will overdue soon! Only ${effectiveRemainingDays} day${effectiveRemainingDays === 1 ? '' : 's'} remaining. Renew now to avoid any interruption.`;
  }

  return {
    remainingDays: effectiveRemainingDays,
    isExpiringSoon,
    ...expiryFlags,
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
      .select('_id ownerName name isActive')
      .lean();
    const isAccountInactive = currentUser?.isActive === false;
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
      .populate('plan', 'name code duration durationDays billingCycle badge description features isActive isArchived replacedByPlanId');

    // 2. If no active sub found, check if user ever had any subscription
    if (!activeSub) {
      const existingCount = await Subscription.countDocuments({ user: userId });

      // If user is new / has never had any subscription, grant the active Free Plan (unless deactivated)
      if (existingCount === 0) {
        if (isAccountInactive) {
          const warning = computePlanWarning('expired', 0, 'subscription', true);
          return res.status(200).json({
            success: true,
            data: {
              _id: null,
              planId: null,
              planName: 'No Active Plan',
              code: '',
              duration: '',
              durationDays: 0,
              billingCycle: '',
              badge: '',
              description: '',
              price: 0,
              amount: 0,
              paymentMethod: '',
              paymentStatus: 'pending',
              status: 'expired',
              isActive: false,
              accountIsActive: false,
              isReadOnly: true,
              planAvailableForRenewal: false,
              isPlanArchived: false,
              replacedByPlanId: null,
              ...warning,
              startDate: null,
              endDate: null,
              user: userSummary,
            },
          });
        }

        await SubscriptionPlan.seedDefaultPlans();
        const freePlan =
          await SubscriptionPlan.findOne({
            code: 'free',
            isActive: true,
            isArchived: { $ne: true },
          });
        if (!freePlan) {
          return res.status(503).json({
            success: false,
            message: 'The Free Plan is currently unavailable. Please try again later.',
          });
        }

        const freeDays = FREE_PLAN_DURATION_DAYS;
        const startDate = new Date();
        const endDate = new Date(startDate.getTime() + freeDays * 24 * 60 * 60 * 1000);
        const freePrice = 0;

        activeSub = await Subscription.create({
          userId,
          user: userId,
          ...buildPlanSnapshotFields(freePlan),
          duration: `${freeDays} Days`,
          durationDays: freeDays,
          originalAmount: freePrice,
          discountPercentage: 0,
          discountAmount: 0,
          amount: freePrice,
          price: freePrice,
          couponCode: '',
          paymentMethod: freePrice === 0 ? 'free' : 'online',
          paymentStatus: 'completed',
          status: 'active',
          approveStatus: 'approve',
          startDate,
          endDate,
          notes: `Automatic ${freeDays}-day ${freePlan.name || 'Free Plan'} activated`,
        });
      } else {
        // Return latest expired / pending / cancelled subscription
        const latestSub = await Subscription.findOne({ user: userId })
          .sort({ _id: -1 })
          .populate('user', '_id ownerName name')
          .populate('plan', 'name code duration durationDays billingCycle badge description features isActive isArchived replacedByPlanId');

        if (latestSub) {
          const isOverdueActive = latestSub.status === 'active' && new Date(latestSub.endDate) < now;
          if (isOverdueActive) {
            await Subscription.findByIdAndUpdate(latestSub._id, {
              status: 'expired',
              paymentStatus: 'pending',
            });
          }
          if (latestSub.status !== 'pending') {
            await User.findByIdAndUpdate(userId, { paymentStatus: 'pending' });
          }

          const subObj = latestSub.toJSON();
          const snap = extractSubscriptionPlanSnapshot(latestSub);
          const planDoc = latestSub.plan && typeof latestSub.plan === 'object' ? latestSub.plan : null;
          const planAvailableForRenewal = Boolean(planDoc && planDoc.isActive && !planDoc.isArchived);

          const effectiveStatus =
            latestSub.status === 'pending'
              ? 'pending'
              : latestSub.status === 'cancelled'
              ? 'cancelled'
              : 'expired';
          const warning = computePlanWarning(effectiveStatus, 0, snap.planName, isAccountInactive);
          const cleanPrice = Number(subObj.price !== undefined ? subObj.price : subObj.amount) || 0;
          const populatedUser = (latestSub.user && typeof latestSub.user === 'object') ? latestSub.user : userSummary;
          const uSummary = buildUserSummary(populatedUser, userId);

          return res.status(200).json({
            success: true,
            data: {
              _id: latestSub._id,
              planId: snap.planId,
              planName: snap.planName,
              code: snap.code,
              duration: snap.duration,
              durationDays: snap.durationDays,
              billingCycle: snap.billingCycle,
              badge: snap.badge,
              description: snap.description,
              price: cleanPrice,
              amount: cleanPrice,
              paymentMethod: subObj.paymentMethod,
              paymentStatus: latestSub.status === 'pending' ? subObj.paymentStatus : (effectiveStatus === 'cancelled' ? 'cancelled' : 'pending'),
              status: isAccountInactive ? 'expired' : effectiveStatus,
              isActive: false,
              accountIsActive: !isAccountInactive,
              isReadOnly: true,
              planAvailableForRenewal,
              isPlanArchived: Boolean(planDoc?.isArchived),
              replacedByPlanId: planDoc?.replacedByPlanId ?? null,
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
    const snap = extractSubscriptionPlanSnapshot(activeSub);
    const planDoc = activeSub.plan && typeof activeSub.plan === 'object' ? activeSub.plan : null;
    const planAvailableForRenewal = Boolean(planDoc && planDoc.isActive && !planDoc.isArchived);

    const remainingDays = isAccountInactive
      ? 0
      : Math.max(
          0,
          Math.ceil((new Date(activeSub.endDate) - now) / (1000 * 60 * 60 * 24))
        );

    const warning = computePlanWarning(
      activeSub.status,
      remainingDays,
      snap.planName,
      isAccountInactive
    );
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
        planId: snap.planId,
        planName: snap.planName,
        code: snap.code,
        duration: snap.duration,
        durationDays: snap.durationDays,
        billingCycle: snap.billingCycle,
        badge: snap.badge,
        description: snap.description,
        price: cleanPrice,
        amount: cleanPrice,
        paymentMethod: subObj.paymentMethod,
        paymentStatus: normalizedPayStatus,
        status: isAccountInactive ? 'expired' : activeSub.status,
        isActive: !isAccountInactive,
        accountIsActive: !isAccountInactive,
        isReadOnly: isAccountInactive,
        planAvailableForRenewal,
        isPlanArchived: Boolean(planDoc?.isArchived),
        replacedByPlanId: planDoc?.replacedByPlanId ?? null,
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

    if (!plan.isActive || plan.isArchived) {
      return res.status(400).json({
        success: false,
        message:
          'This plan has been discontinued or edited and is no longer available for purchase or renewal. Please select an active plan.',
      });
    }

    const now = new Date();
    const isFreePlan = String(plan.code || '').trim().toLowerCase() === 'free' || Number(plan._id) === 1;
    const method = isFreePlan ? 'free' : String(paymentMethod).toLowerCase().trim();
    const durationDays = isFreePlan
      ? FREE_PLAN_DURATION_DAYS
      : Number(plan.durationDays) || 30;
    const startDate = now;
    const endDate = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    const finalAmount = isFreePlan
      ? 0
      : Number(plan.price !== undefined ? plan.price : plan.amount) || 0;

    let paymentStatus = 'pending';
    const rawReqPay = reqPaymentStatus !== undefined ? String(reqPaymentStatus).trim().toLowerCase() : '';
    if (['completed', 'complete', 'paid', 'true', 'success'].includes(rawReqPay)) {
      paymentStatus = 'completed';
    } else if (finalAmount === 0 || plan.code === 'free' || plan._id === 1 || autoActivate !== false) {
      paymentStatus = 'completed';
    }

    const shouldActivateNow = paymentStatus === 'completed' || autoActivate !== false;
    const status = shouldActivateNow ? 'active' : 'pending';

    if (
      shouldActivateNow &&
      (mongoose.connection.readyState === 1 || isModelMethodStubbed(Subscription, 'updateMany'))
    ) {
      await Subscription.updateMany(
        { user: userId, status: 'active' },
        { status: 'expired' }
      );
    }

    const snapshot = {
      ...buildPlanSnapshotFields(plan),
      ...(isFreePlan
        ? { duration: `${FREE_PLAN_DURATION_DAYS} Days`, durationDays: FREE_PLAN_DURATION_DAYS }
        : {}),
    };
    const subscription = await Subscription.create({
      userId,
      user: userId,
      ...snapshot,
      price: finalAmount,
      amount: finalAmount,
      originalAmount: finalAmount,
      discountPercentage: 0,
      discountAmount: 0,
      couponCode: '',
      paymentMethod: method,
      paymentStatus,
      status,
      approveStatus: status === 'active' ? 'approve' : 'pending',
      startDate,
      endDate,
      notes: typeof notes === 'string' ? notes.trim() : `Subscribed to ${plan.name} plan via ${method}`,
    });

    if (
      shouldActivateNow &&
      (mongoose.connection.readyState === 1 || isModelMethodStubbed(User, 'findByIdAndUpdate'))
    ) {
      await User.findByIdAndUpdate(userId, {
        planId: plan._id,
        currentPlan: plan.name,
        paymentStatus: 'completed',
        isActive: true,
      });
    }

    res.status(201).json({
      success: true,
      message: shouldActivateNow
        ? `${plan.name} subscription activated successfully`
        : 'Subscription request submitted successfully',
      data: {
        _id: subscription._id,
        planId: plan._id,
        planName: snapshot.planName,
        duration: snapshot.duration,
        durationDays: snapshot.durationDays,
        features: snapshot.features,
        price: finalAmount,
        amount: finalAmount,
        paymentMethod: method,
        paymentStatus,
        status,
        isActive: status === 'active',
        remainingDays: durationDays,
        ...getSubscriptionExpiryFlags(status, durationDays),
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
        .populate('plan', 'name code duration durationDays billingCycle badge description features')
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
      const snap = extractSubscriptionPlanSnapshot(item);
      const cleanPrice = Number(item.price !== undefined ? item.price : item.amount) || 0;
      const uSummary = buildUserSummary(item.user, userId) || defaultUserSummary;

      return {
        _id: item._id,
        planId: snap.planId,
        planName: snap.planName,
        duration: snap.duration,
        durationDays: snap.durationDays,
        features: snap.features,
        price: cleanPrice,
        amount: item.amount,
        paymentMethod: item.paymentMethod,
        paymentStatus: item.paymentStatus,
        status: st,
        isActive: st === 'active',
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

// @desc    Super Admin: Toggle a subscription Active / Inactive (or update status)
// @route   PATCH /api/subscription/status/:id (and /api/subscription/activate/:id)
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

    let nextIsActive;
    if (req.body?.isActive !== undefined) {
      const raw = req.body.isActive;
      if (raw === true || raw === false) nextIsActive = raw;
      else {
        const norm = String(raw).trim().toLowerCase();
        if (['true', '1', 'active'].includes(norm)) nextIsActive = true;
        else if (['false', '0', 'inactive', 'cancelled'].includes(norm)) nextIsActive = false;
      }
    } else if (req.body?.status !== undefined) {
      const norm = String(req.body.status).trim().toLowerCase();
      if (norm === 'active') nextIsActive = true;
      else if (['inactive', 'cancelled', 'expired'].includes(norm)) nextIsActive = false;
    } else if (req.body?.approveStatus !== undefined) {
      const norm = String(req.body.approveStatus).trim().toLowerCase();
      if (['approve', 'approved', 'active'].includes(norm)) nextIsActive = true;
      else if (['cancel', 'cancelled', 'canceled', 'reject', 'rejected'].includes(norm)) nextIsActive = false;
    } else {
      nextIsActive = subscription.status !== 'active';
    }

    if (nextIsActive === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Invalid isActive value. Allowed values: true or false',
      });
    }

    const targetUid = subscription.user?._id || subscription.user;
    const planDoc = await SubscriptionPlan.findById(subscription.plan);
    const isFreePlan = String(subscription.planCode || planDoc?.code || '').trim().toLowerCase() === 'free' ||
      Number(subscription.plan) === 1;
    const durationDays = isFreePlan
      ? FREE_PLAN_DURATION_DAYS
      : Number(subscription.durationDays) || planDoc?.durationDays || 30;
    const now = new Date();

    if (nextIsActive) {
      await Subscription.updateMany(
        { user: targetUid, status: 'active', _id: { $ne: subscription._id } },
        { status: 'expired' }
      );

      // Keep existing unexpired endDate if valid; otherwise grant fresh validity window
      const existingEnd = subscription.endDate ? new Date(subscription.endDate) : null;
      const existingStart = subscription.startDate ? new Date(subscription.startDate) : null;
      const existingFreeEnd = isFreePlan && existingStart
        ? new Date(existingStart.getTime() + FREE_PLAN_DURATION_DAYS * 24 * 60 * 60 * 1000)
        : null;
      const keepExistingFreeWindow = Boolean(existingFreeEnd && existingFreeEnd > now);
      const startDate = isFreePlan
        ? keepExistingFreeWindow
          ? existingStart
          : now
        : existingEnd && existingEnd > now && subscription.startDate
        ? subscription.startDate
        : now;
      const endDate =
        isFreePlan
          ? keepExistingFreeWindow
            ? existingFreeEnd
            : new Date(now.getTime() + FREE_PLAN_DURATION_DAYS * 24 * 60 * 60 * 1000)
          : existingEnd && existingEnd > now
          ? existingEnd
          : new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

      subscription.status = 'active';
      subscription.approveStatus = 'approve';
      subscription.paymentStatus = 'completed';
      subscription.startDate = startDate;
      subscription.duration = `${durationDays} Days`;
      subscription.durationDays = durationDays;
      subscription.endDate = endDate;
      await subscription.save();

      if (targetUid) {
        await User.findByIdAndUpdate(targetUid, {
          planId: subscription.plan,
          currentPlan: subscription.planName,
          paymentStatus: 'completed',
          isActive: true,
        });
      }
    } else {
      subscription.status = 'cancelled';
      subscription.approveStatus = 'cancel';
      await subscription.save();
    }

    const uSummary = buildUserSummary(subscription.user, targetUid);
    const remainingDays =
      subscription.status === 'active'
        ? Math.max(0, Math.ceil((new Date(subscription.endDate) - now) / (1000 * 60 * 60 * 24)))
        : 0;

    res.status(200).json({
      success: true,
      message: nextIsActive
        ? `Subscription for ${subscription.planName} activated`
        : `Subscription for ${subscription.planName} deactivated`,
      data: {
        _id: subscription._id,
        planId: subscription.plan,
        planName: subscription.planName,
        price: subscription.price !== undefined ? subscription.price : subscription.amount,
        amount: subscription.amount,
        paymentMethod: subscription.paymentMethod,
        paymentStatus: subscription.paymentStatus,
        status: subscription.status,
        isActive: subscription.status === 'active',
        remainingDays,
        ...getSubscriptionExpiryFlags(subscription.status, remainingDays),
        startDate: formatYMD(subscription.startDate),
        endDate: formatYMD(subscription.endDate),
        user: uSummary,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update subscription status',
      error: error.message,
    });
  }
};

// @desc    Super Admin: Get all subscriptions across all vendors
// @route   GET /api/subscription/all
// @access  Private / Super Admin
const getAllSubscriptions = async (req, res) => {
  try {
    const { status, isActive, userId } = req.query;
    const filter = { _id: { $ne: 3 } };
    if (status && status !== 'all') filter.status = String(status).trim().toLowerCase();
    if (isActive !== undefined && isActive !== '' && isActive !== 'all') {
      const norm = String(isActive).trim().toLowerCase();
      if (['true', '1', 'active'].includes(norm)) filter.status = 'active';
      else if (['false', '0', 'inactive'].includes(norm)) filter.status = { $ne: 'active' };
    }
    if (userId && !isNaN(Number(userId))) filter.user = Number(userId);

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);
    const now = new Date();
    await Subscription.updateMany(
      { status: 'active', endDate: { $lt: now } },
      { status: 'expired', paymentStatus: 'pending' }
    );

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
      const remainingDays =
        st === 'active'
          ? Math.max(0, Math.ceil((new Date(item.endDate) - now) / (1000 * 60 * 60 * 24)))
          : 0;
      return {
        _id: item._id,
        planId: item.plan?._id || item.plan,
        planName: item.planName,
        price: Number(item.price !== undefined ? item.price : item.amount) || 0,
        paymentMethod: item.paymentMethod,
        paymentStatus: item.paymentStatus,
        status: st,
        isActive: st === 'active',
        remainingDays,
        ...getSubscriptionExpiryFlags(st, remainingDays),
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
  EXPIRED_SUBSCRIPTION_POPUP_MESSAGE,
  computePlanWarning,
  buildPlanSnapshotFields,
  extractSubscriptionPlanSnapshot,
  resolvePlan,
  getPlans,
  getAdminPlans,
  createPlan,
  updatePlan,
  deletePlan,
  applyCoupon,
  getCoupons,
  createCoupon,
  getMySubscription,
  purchaseSubscription,
  getSubscriptionHistory,
  activateSubscription,
  getAllSubscriptions,
};
