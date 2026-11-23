const express = require('express');
const router = express.Router();
const {
  submitContactUs,
  getContactUsList,
  getContactUsById,
  updateContactUsStatus,
  deleteContactUs,
} = require('../controllers/contactUsController');

// Submit inquiry (Public) and View inquiries
router.route('/')
  .post(submitContactUs)
  .get(getContactUsList);

// Single inquiry operations
router.route('/:id')
  .get(getContactUsById)
  .patch(updateContactUsStatus)
  .put(updateContactUsStatus)
  .delete(deleteContactUs);

module.exports = router;
