const express = require('express');
const router = express.Router();
const {
  getPlans,
  updatePlan,
  applyCoupon,
  getCoupons,
  createCoupon,
  getMySubscription,
  purchaseSubscription,
  getSubscriptionHistory,
  activateSubscription,
} = require('../controllers/subscriptionController');
const { protect, requireSuperAdmin } = require('../middleware/authMiddleware');

// Public / Protected routes: View & customize plans
router.get('/plans', getPlans);
router.put('/plans/:id', requireSuperAdmin, updatePlan);
router.patch('/plans/:id', requireSuperAdmin, updatePlan);

// Coupon endpoints
router.post('/apply-coupon', applyCoupon);
router.get('/coupons', getCoupons);
router.post('/coupons', requireSuperAdmin, createCoupon);

// User Subscription routes
router.get('/my-subscription', protect, getMySubscription);
router.get('/current', protect, getMySubscription);
router.post('/purchase', protect, purchaseSubscription);
router.get('/history', protect, getSubscriptionHistory);

// Admin / Activation route (Super Admin only)
router.patch('/activate/:id', requireSuperAdmin, activateSubscription);
router.patch('/approve/:id', requireSuperAdmin, activateSubscription);

module.exports = router;
