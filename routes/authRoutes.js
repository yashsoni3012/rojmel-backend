const express = require('express');
const router = express.Router();
const {
  checkEmailAvailability,
  registerUser,
  loginUser,
  logoutUser,
  forgotPassword,
  verifyResetToken,
  resetPassword,
  changePassword,
  getMe,
  getProfile,
  updateProfile,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const {
  loginIpLimiter,
  loginEmailLimiter,
  registerIpLimiter,
  registerEmailLimiter,
  forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter,
  resetPasswordLimiter,
  resetPasswordIpLimiter,
} = require('../middleware/authRateLimit.middleware');

// Public auth routes (Protected by rate limiters)
router.get('/check-email', checkEmailAvailability);
router.post('/check-email', checkEmailAvailability);
router.post('/register', registerIpLimiter, registerEmailLimiter, registerUser);
router.post('/login', loginIpLimiter, loginEmailLimiter, loginUser);
router.post('/forgot-password', forgotPasswordIpLimiter, forgotPasswordEmailLimiter, forgotPassword);
router.get('/reset-password/:token', resetPasswordIpLimiter, resetPasswordLimiter, verifyResetToken);
router.post('/reset-password/:token', resetPasswordIpLimiter, resetPasswordLimiter, resetPassword);

// Protected routes (Requires Token in HttpOnly Cookie or Bearer Header)
router.post('/logout', protect, logoutUser);
router.get('/me', protect, getMe);
router.get('/profile', protect, getProfile);
router.patch('/profile', protect, updateProfile);
router.put('/profile', protect, updateProfile);
router.post('/change-password', protect, changePassword);
router.patch('/change-password', protect, changePassword);

module.exports = router;

