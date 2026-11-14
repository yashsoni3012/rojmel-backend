const express = require('express');
const router = express.Router();
const {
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

// Public auth routes
router.post('/register', registerUser);
router.post('/login', loginUser);
router.post('/forgot-password', forgotPassword);
router.get('/reset-password/:token', verifyResetToken);
router.post('/reset-password/:token', resetPassword);

// Protected routes (Requires Token in HttpOnly Cookie or Bearer Header)
router.post('/logout', protect, logoutUser);
router.get('/me', protect, getMe);
router.get('/profile', protect, getProfile);
router.patch('/profile', protect, updateProfile);
router.put('/profile', protect, updateProfile);
router.post('/change-password', protect, changePassword);
router.patch('/change-password', protect, changePassword);

module.exports = router;

