const express = require('express');
const router = express.Router();
const {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} = require('../controllers/categoryController');
const { protectCategoryRoute, requireActiveSubscription } = require('../middleware/authMiddleware');

// Allow both authenticated Super Admin (adminToken) and Vendor (token)
router.use(protectCategoryRoute);

// /api/categories
router.route('/')
  .get(getCategories)
  .post(requireActiveSubscription, createCategory);

// /api/categories/:id
router.route('/:id')
  .get(getCategoryById)
  .patch(requireActiveSubscription, updateCategory)
  .put(requireActiveSubscription, updateCategory)
  .delete(requireActiveSubscription, deleteCategory);

module.exports = router;

