const express = require('express');
const router = express.Router();
const {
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
} = require('../controllers/subscriptionController');
const { protect, requireSuperAdmin } = require('../middleware/authMiddleware');

// Public plan catalog and Super Admin plan management
router.get('/plans/admin', requireSuperAdmin, getAdminPlans);
router.get('/plans', getPlans);
router.post('/plans', requireSuperAdmin, createPlan);
router.put('/plans/:id', requireSuperAdmin, updatePlan);
router.patch('/plans/:id', requireSuperAdmin, updatePlan);
router.delete('/plans/:id', requireSuperAdmin, deletePlan);

// Coupon endpoints
router.post('/apply-coupon', applyCoupon);
router.get('/coupons', getCoupons);
router.post('/coupons', requireSuperAdmin, createCoupon);

// User Subscription routes
router.get('/my-subscription', protect, getMySubscription);
router.get('/current', protect, getMySubscription);
router.post('/purchase', protect, purchaseSubscription);
router.get('/history', protect, getSubscriptionHistory);

// Admin / Status toggle routes (Super Admin only)
router.get('/all', requireSuperAdmin, getAllSubscriptions);
router.patch('/status/:id', requireSuperAdmin, activateSubscription);
router.put('/status/:id', requireSuperAdmin, activateSubscription);
router.patch('/activate/:id', requireSuperAdmin, activateSubscription);
router.put('/activate/:id', requireSuperAdmin, activateSubscription);
router.patch('/approve/:id', requireSuperAdmin, activateSubscription);
router.put('/approve/:id', requireSuperAdmin, activateSubscription);

module.exports = router;
