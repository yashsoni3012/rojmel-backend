const express = require('express');
const router = express.Router();
const {
  getPetrols,
  getPetrolById,
  createPetrol,
  updatePetrol,
  deletePetrol,
  getPetrolStats,
} = require('../controllers/petrolController');
const { protect, requireActiveSubscription } = require('../middleware/authMiddleware');

// Protect all petrol routes (Requires HttpOnly Cookie or Bearer token)
router.use(protect);

// /api/petrol/stats/summary
router.get('/stats/summary', getPetrolStats);

// /api/petrol
router.route('/')
  .get(getPetrols)
  .post(requireActiveSubscription, createPetrol);

// /api/petrol/:id
router.route('/:id')
  .get(getPetrolById)
  .patch(requireActiveSubscription, updatePetrol)
  .put(requireActiveSubscription, updatePetrol)
  .delete(requireActiveSubscription, deletePetrol);

module.exports = router;
