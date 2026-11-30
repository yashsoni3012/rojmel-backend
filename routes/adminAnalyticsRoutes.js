const express = require('express');
const router = express.Router();
const { requireSuperAdmin } = require('../middleware/authMiddleware');
const {
  getAnalyticsOverview,
  getAnalyticsPages,
  getAnalyticsEvents,
  getAnalyticsTraffic,
  getAnalyticsAudience,
  getAnalyticsNavigation,
  getAnalyticsRealtime,
} = require('../controllers/adminAnalyticsController');

// All GA4 analytics routes require Super Admin authentication
router.use(requireSuperAdmin);

router.get('/overview', getAnalyticsOverview);
router.get('/pages', getAnalyticsPages);
router.get('/events', getAnalyticsEvents);
router.get('/traffic', getAnalyticsTraffic);
router.get('/audience', getAnalyticsAudience);
router.get('/navigation', getAnalyticsNavigation);
router.get('/realtime', getAnalyticsRealtime);

module.exports = router;
