const express = require('express');
const router = express.Router();
const { requireSuperAdmin } = require('../middleware/authMiddleware');
const {
  getBusinessTypes,
  submitContactUs,
  getContactUsList,
  getContactUsById,
  updateContactUsStatus,
  deleteContactUs,
} = require('../controllers/contactUsController');

// Dropdown options
router.get('/business-types', getBusinessTypes);

// Submit inquiry (Public) and View inquiries (Super Admin only)
router.route('/')
  .post(submitContactUs)
  .get(requireSuperAdmin, getContactUsList);

// Single inquiry operations (Super Admin only)
router.route('/:id')
  .get(requireSuperAdmin, getContactUsById)
  .patch(requireSuperAdmin, updateContactUsStatus)
  .put(requireSuperAdmin, updateContactUsStatus)
  .delete(requireSuperAdmin, deleteContactUs);

module.exports = router;
