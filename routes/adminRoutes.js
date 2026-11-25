const express = require('express');
const router = express.Router();
const {
  getAdminProfile,
  updateAdminProfile,
  getAllUsers,
  getUserById,
} = require('../controllers/adminController');
const { changePassword } = require('../controllers/authController');
const { protect, requireSuperAdmin } = require('../middleware/authMiddleware');

// Super Admin Only: Get all users / vendors (High Security)
router.route('/users')
  .get(requireSuperAdmin, getAllUsers);

router.route('/users/:id')
  .get(requireSuperAdmin, getUserById);

// Aliases for /vendors
router.route('/vendors')
  .get(requireSuperAdmin, getAllUsers);

router.route('/vendors/:id')
  .get(requireSuperAdmin, getUserById);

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

