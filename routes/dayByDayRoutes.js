const express = require('express');
const router = express.Router();
const {
  getDayByDay,
  getDayByDayStats,
  getDayDetails,
} = require('../controllers/dayByDayController');
const { protect } = require('../middleware/authMiddleware');

// Protect all day-by-day routes
router.use(protect);

// /api/day-by-day/stats/summary
router.get('/stats/summary', getDayByDayStats);

// /api/day-by-day
router.get('/', getDayByDay);

// /api/day-by-day/:date (e.g. 17-11-2026 or 2026-11-17)
router.get('/:date', getDayDetails);

module.exports = router;
