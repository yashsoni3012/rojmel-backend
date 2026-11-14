const express = require('express');
const router = express.Router();
const {
  getAdminProfile,
  updateAdminProfile,
} = require('../controllers/adminController');
const { changePassword } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

// /api/admin/profile (Protected - Requires Token in Cookie or Header)
router.route('/profile')
  .get(protect, getAdminProfile)
  .patch(protect, updateAdminProfile)
  .put(protect, updateAdminProfile);

// /api/admin/change-password
router.route('/change-password')
  .patch(protect, changePassword)
  .post(protect, changePassword);

module.exports = router;

