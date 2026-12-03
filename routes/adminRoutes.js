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
  updateUserStatus,
  approveUserById,
  deleteUserById,
} = require('../controllers/adminController');
const {
  getSubscriptionRevenueReport,
  getTopPerformingVendorsReport,
} = require('../controllers/adminReportController');
const {
  createAdminAnnouncement,
  getAdminAnnouncements,
  getAdminAnnouncementById,
  deleteAdminAnnouncement,
} = require('../controllers/adminAnnouncementController');
const { changePassword } = require('../controllers/authController');
const { requireSuperAdmin } = require('../middleware/authMiddleware');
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

// Super Admin Only: Get, Edit, Toggle Status (Active/Inactive), Delete users / vendors (High Security)
router.route('/all-users')
  .get(requireSuperAdmin, getAllUsers);

router.route('/all-users/:id')
  .get(requireSuperAdmin, getUserById)
  .patch(requireSuperAdmin, updateUserById)
  .put(requireSuperAdmin, updateUserById)
  .delete(requireSuperAdmin, deleteUserById);

router.route('/all-users/:id/status')
  .patch(requireSuperAdmin, updateUserStatus)
  .put(requireSuperAdmin, updateUserStatus);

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

router.route('/users/:id/status')
  .patch(requireSuperAdmin, updateUserStatus)
  .put(requireSuperAdmin, updateUserStatus);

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

router.route('/vendors/:id/status')
  .patch(requireSuperAdmin, updateUserStatus)
  .put(requireSuperAdmin, updateUserStatus);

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

// Super Admin Reports
router.get('/reports/subscription-revenue', requireSuperAdmin, getSubscriptionRevenueReport);
router.get('/reports/top-performing-vendors', requireSuperAdmin, getTopPerformingVendorsReport);

// Super Admin Announcements
router.route('/announcement')
  .get(requireSuperAdmin, getAdminAnnouncements)
  .post(requireSuperAdmin, createAdminAnnouncement);

router.route('/announcement/:id')
  .get(requireSuperAdmin, getAdminAnnouncementById)
  .delete(requireSuperAdmin, deleteAdminAnnouncement);

router.route('/announcements')
  .get(requireSuperAdmin, getAdminAnnouncements)
  .post(requireSuperAdmin, createAdminAnnouncement);

router.route('/announcements/:id')
  .get(requireSuperAdmin, getAdminAnnouncementById)
  .delete(requireSuperAdmin, deleteAdminAnnouncement);

module.exports = router;
