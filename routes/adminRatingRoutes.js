const express = require('express');
const router = express.Router();
const { requireSuperAdmin } = require('../middleware/authMiddleware');
const {
  getAdminRatingsOverview,
  getAdminRatings,
  getAdminRatingById,
  updateAdminRatingStatus,
  deleteAdminRating,
} = require('../controllers/ratingController');

router.use(requireSuperAdmin);

router.get('/overview', getAdminRatingsOverview);
router.get('/', getAdminRatings);
router.get('/:id', getAdminRatingById);
router.patch('/:id/status', updateAdminRatingStatus);
router.put('/:id/status', updateAdminRatingStatus);
router.delete('/:id', deleteAdminRating);

module.exports = router;
