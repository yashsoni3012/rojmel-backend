const express = require('express');
const router = express.Router();
const {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} = require('../controllers/categoryController');
const { protect } = require('../middleware/authMiddleware');

// Protect all category routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/categories
router.route('/')
  .get(getCategories)
  .post(createCategory);

// /api/categories/:id
router.route('/:id')
  .get(getCategoryById)
  .patch(updateCategory)
  .put(updateCategory)
  .delete(deleteCategory);

module.exports = router;

