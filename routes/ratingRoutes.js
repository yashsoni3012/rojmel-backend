const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  submitRating,
  getMyRating,
  updateMyRating,
} = require('../controllers/ratingController');

router.use(protect);

router.post('/', submitRating);
router.route('/my')
  .get(getMyRating)
  .post(submitRating)
  .patch(updateMyRating)
  .put(updateMyRating);

module.exports = router;
