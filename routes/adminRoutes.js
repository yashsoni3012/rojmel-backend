const express = require('express');
const router = express.Router();
const {
  adminLogin,
  adminLogout,
  adminForgotPassword,
  adminVerifyResetToken,
  adminResetPassword,
  getAdminProfile,
  updateAdminProfile,
  getAllUsers,
  getUserById,
  updateUserById,
  approveUserById,
  deleteUserById,
} = require('../controllers/adminController');
const { changePassword } = require('../controllers/authController');
const { requireSuperAdmin } = require('../middleware/authMiddleware');
const adminAnalyticsRoutes = require('./adminAnalyticsRoutes');
const {
  loginIpLimiter,
  loginEmailLimiter,
  forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter,
  resetPasswordLimiter,
  resetPasswordIpLimiter,
} = require('../middleware/authRateLimit.middleware');

// Public Super Admin Auth routes (Rate Limited)
router.post('/login', loginIpLimiter, loginEmailLimiter, adminLogin);
router.post('/forgot-password', forgotPasswordIpLimiter, forgotPasswordEmailLimiter, adminForgotPassword);
router.get('/reset-password/:token', resetPasswordIpLimiter, resetPasswordLimiter, adminVerifyResetToken);
router.post('/reset-password/:token', resetPasswordIpLimiter, resetPasswordLimiter, adminResetPassword);

// Super Admin Logout
router.post('/logout', requireSuperAdmin, adminLogout);

// Super Admin Only: Get, Edit, Approve/Reject, Delete users / vendors (High Security)
router.route('/all-users')
  .get(requireSuperAdmin, getAllUsers);

router.route('/all-users/:id')
  .get(requireSuperAdmin, getUserById)
  .patch(requireSuperAdmin, updateUserById)
  .put(requireSuperAdmin, updateUserById)
  .delete(requireSuperAdmin, deleteUserById);

router.route('/all-users/:id/approve')
  .patch(requireSuperAdmin, approveUserById)
  .put(requireSuperAdmin, approveUserById);

// Aliases for /users
router.route('/users')
  .get(requireSuperAdmin, getAllUsers);

router.route('/users/:id')
  .get(requireSuperAdmin, getUserById)
  .patch(requireSuperAdmin, updateUserById)
  .put(requireSuperAdmin, updateUserById)
  .delete(requireSuperAdmin, deleteUserById);

router.route('/users/:id/approve')
  .patch(requireSuperAdmin, approveUserById)
  .put(requireSuperAdmin, approveUserById);

// Aliases for /vendors
router.route('/vendors')
  .get(requireSuperAdmin, getAllUsers);

router.route('/vendors/:id')
  .get(requireSuperAdmin, getUserById)
  .patch(requireSuperAdmin, updateUserById)
  .put(requireSuperAdmin, updateUserById)
  .delete(requireSuperAdmin, deleteUserById);

router.route('/vendors/:id/approve')
  .patch(requireSuperAdmin, approveUserById)
  .put(requireSuperAdmin, approveUserById);

// /api/admin/profile (Protected - Requires Super Admin Token)
router.route('/profile')
  .get(requireSuperAdmin, getAdminProfile)
  .patch(requireSuperAdmin, updateAdminProfile)
  .put(requireSuperAdmin, updateAdminProfile);

// /api/admin/change-password
router.route('/change-password')
  .patch(requireSuperAdmin, changePassword)
  .post(requireSuperAdmin, changePassword);

// /api/admin/analytics/* (Protected - Super Admin Vercel Web Analytics)
router.use('/analytics', adminAnalyticsRoutes);

module.exports = router;
