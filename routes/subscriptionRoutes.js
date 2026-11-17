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
const { protect } = require('../middleware/authMiddleware');

// Public / Protected routes: View & customize plans
router.get('/plans', getPlans);
router.put('/plans/:id', protect, updatePlan);
router.patch('/plans/:id', protect, updatePlan);

// Coupon endpoints
router.post('/apply-coupon', applyCoupon);
router.get('/coupons', getCoupons);
router.post('/coupons', protect, createCoupon);

// User Subscription routes
router.get('/my-subscription', protect, getMySubscription);
router.get('/current', protect, getMySubscription);
router.post('/purchase', protect, purchaseSubscription);
router.get('/history', protect, getSubscriptionHistory);

// Admin / Activation route
router.patch('/activate/:id', protect, activateSubscription);
router.patch('/approve/:id', protect, activateSubscription);

module.exports = router;
