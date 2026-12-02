const Category = require('../models/Category');
const { getPaginationParams, formatPagination } = require('../utils/paginationHelper');
const { getAuthUserId } = require('../utils/authHelper');

const parseBooleanFlag = (value) => {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return undefined;
};

// @desc    Get all categories with pagination & filters
// @route   GET /api/categories
// @access  Public / Protected
const getCategories = async (req, res) => {
  try {
    const {
      type,
      search,
      isActive,
      page = 1,
      limit = 20,
      item_per_page,
      sortBy = '_id',
      order = 'desc',
    } = req.query;

    const filter = {};
    const authUserId = getAuthUserId(req);
    const isSuperAdmin = Boolean(
      req.isSuperAdmin || String(req.user?.role || '').toLowerCase().trim() === 'super_admin'
    );

    if (!isSuperAdmin) {
      // Every vendor sees only active default categories + their own active custom categories
      filter.$or = [{ userId: authUserId }, { isDefault: true }, { userId: null }];
      filter.isActive = true;
    } else if (isActive !== undefined && isActive !== 'all') {
      const parsedActive = parseBooleanFlag(isActive);
      if (parsedActive !== undefined) {
        filter.isActive = parsedActive;
      }
    }

    if (type) {
      const lowerType = type.toLowerCase().trim();
      if (['savings', 'saving', 'invest', 'investment'].includes(lowerType)) {
        filter.type = { $in: ['savings', 'saving', 'invest', 'investment'] };
      } else {
        filter.type = lowerType;
      }
    }

    if (search) {
      filter.name = { $regex: search, $options: 'i' };
    }

    const { page: currentPage, limit: itemPerPage, skip } = getPaginationParams(req.query, 20);

    const sortOrder = order === 'asc' ? 1 : -1;
    const sortField = sortBy === 'id' ? '_id' : sortBy;

    // Last posted data first (descending order)
    const [categories, totalItems] = await Promise.all([
      Category.find(filter)
        .select('-description -isDefault -userId')
        .sort({ [sortField]: sortOrder, _id: sortOrder })
        .skip(skip)
        .limit(itemPerPage),
      Category.countDocuments(filter),
    ]);

    const pagInfo = formatPagination(totalItems, currentPage, itemPerPage);

    res.status(200).json({
      success: true,
      ...pagInfo,
      data: categories,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch categories',
      error: error.message,
    });
  }
};

// @desc    Get single category by ID
// @route   GET /api/categories/:id
// @access  Public / Protected
const getCategoryById = async (req, res) => {
  try {
    const categoryId = Number(req.params.id);
    if (isNaN(categoryId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category ID. Must be a number.',
      });
    }

    const authUserId = getAuthUserId(req);
    const isSuperAdmin = Boolean(
      req.isSuperAdmin || String(req.user?.role || '').toLowerCase().trim() === 'super_admin'
    );
    const query = isSuperAdmin
      ? { _id: categoryId }
      : {
          _id: categoryId,
          isActive: true,
          $or: [{ userId: authUserId }, { isDefault: true }, { userId: null }],
        };

    const category = await Category.findOne(query).select('-description -isDefault -userId');

    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found',
      });
    }

    res.status(200).json({
      success: true,
      data: category,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch category',
      error: error.message,
    });
  }
};

// @desc    Create a category
// @route   POST /api/categories
// @access  Public / Protected
const createCategory = async (req, res) => {
  try {
    const authUserId = getAuthUserId(req);
    const isSuperAdmin = Boolean(
      req.isSuperAdmin || String(req.user?.role || '').toLowerCase().trim() === 'super_admin'
    );
    const { name, type, isActive } = req.body || {};

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Category name is required',
      });
    }

    let categoryType = 'income';
    if (type) {
      const normalizedType = type.toLowerCase().trim();
      if (!['income', 'expense', 'savings', 'saving'].includes(normalizedType)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid category type. Type must be either "income" or "expense" or "savings"',
        });
      }
      categoryType = normalizedType === 'saving' ? 'savings' : normalizedType;
    }

    // Check if category name already exists for this type
    const dupQuery = isSuperAdmin
      ? { name: name.trim(), type: categoryType, $or: [{ isDefault: true }, { userId: null }] }
      : {
          name: name.trim(),
          type: categoryType,
          $or: [{ userId: authUserId }, { isDefault: true }, { userId: null }],
        };

    const existingCategory = await Category.findOne(dupQuery);

    if (existingCategory) {
      return res.status(409).json({
        success: false,
        message: `Category '${name.trim()}' already exists for type '${categoryType}'`,
      });
    }

    let parsedIsActive = true;
    if (isActive !== undefined) {
      const flag = parseBooleanFlag(isActive);
      if (flag !== undefined) parsedIsActive = flag;
    }

    const category = await Category.create({
      userId: isSuperAdmin ? null : authUserId,
      isDefault: isSuperAdmin,
      name: name.trim(),
      type: categoryType,
      isActive: parsedIsActive,
    });

    res.status(201).json({
      success: true,
      message: 'Category created successfully',
      data: category,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to create category',
      error: error.message,
    });
  }
};

// @desc    Update a category (PATCH)
// @route   PATCH /api/categories/:id
// @access  Public / Protected
const updateCategory = async (req, res) => {
  try {
    const categoryId = Number(req.params.id);
    if (isNaN(categoryId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category ID. Must be a number.',
      });
    }

    const { name, type, isActive } = req.body || {};

    const authUserId = getAuthUserId(req);
    const isSuperAdmin = Boolean(
      req.isSuperAdmin || String(req.user?.role || '').toLowerCase().trim() === 'super_admin'
    );
    const findQuery = isSuperAdmin ? { _id: categoryId } : { _id: categoryId, userId: authUserId };

    const category = await Category.findOne(findQuery);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found or unauthorized to edit default category',
      });
    }

    let categoryType = category.type;
    if (type) {
      const normalizedType = type.toLowerCase().trim();
      if (!['income', 'expense', 'savings', 'saving'].includes(normalizedType)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid category type. Type must be either "income" or "expense" or "savings"',
        });
      }
      categoryType = normalizedType === 'saving' ? 'savings' : normalizedType;
    }

    // If updating name/type, ensure no collision
    if (name || type) {
      const targetName = name ? name.trim() : category.name;

      const dupQuery = isSuperAdmin
        ? {
            _id: { $ne: categoryId },
            name: targetName,
            type: categoryType,
            userId: category.userId ?? null,
          }
        : {
            _id: { $ne: categoryId },
            name: targetName,
            type: categoryType,
            $or: [{ userId: authUserId }, { isDefault: true }, { userId: null }],
          };

      const duplicate = await Category.findOne(dupQuery);

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `Category '${targetName}' already exists for type '${categoryType}'`,
        });
      }

      if (name) category.name = targetName;
      category.type = categoryType;
    }

    if (isActive !== undefined) {
      const flag = parseBooleanFlag(isActive);
      if (flag !== undefined) {
        category.isActive = flag;
      }
    }

    const updatedCategory = await category.save();

    res.status(200).json({
      success: true,
      message: 'Category updated successfully',
      data: updatedCategory,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update category',
      error: error.message,
    });
  }
};

// @desc    Delete a category
// @route   DELETE /api/categories/:id
// @access  Public / Protected
const deleteCategory = async (req, res) => {
  try {
    const categoryId = Number(req.params.id);
    if (isNaN(categoryId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category ID. Must be a number.',
      });
    }

    const authUserId = getAuthUserId(req);
    const isSuperAdmin = Boolean(
      req.isSuperAdmin || String(req.user?.role || '').toLowerCase().trim() === 'super_admin'
    );
    const deleteQuery = isSuperAdmin ? { _id: categoryId } : { _id: categoryId, userId: authUserId };

    const category = await Category.findOneAndDelete(deleteQuery);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: 'Category not found or default categories cannot be deleted',
      });
    }

    res.status(200).json({
      success: true,
      message: 'Category deleted successfully',
      data: { id: categoryId },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete category',
      error: error.message,
    });
  }
};

module.exports = {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
};
