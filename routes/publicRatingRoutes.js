const express = require('express');
const router = express.Router();
const {
  getPublicRatingsOverview,
  getPublicRatings,
} = require('../controllers/ratingController');

router.get('/overview', getPublicRatingsOverview);
router.get('/', getPublicRatings);

module.exports = router;
