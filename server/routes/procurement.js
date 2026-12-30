// Smart Procurement Backend MVP (Feature #2A) — read-only plan endpoint.
// Creates no orders, purchase requests, or tables. Only recommends.
const express = require('express');
const router = express.Router();
const { planForForecast, planForRequirement } = require('../services/procurementPlanService');

// GET /api/procurement/plan?requirementId=...
// GET /api/procurement/plan?cropId=...&requiredQtyKg=...[&district=...][&qualityGrade=...][&maxPricePerKg=...]
router.get('/plan', async (req, res) => {
  try {
    const { requirementId, cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg } = req.query;

    if (requirementId) {
      const plan = await planForRequirement(requirementId, { district, requiredQtyKg });
      return res.json({ success: true, mode: 'requirement', ...plan });
    }

    if (!cropId) {
      return res.status(400).json({ error: 'Provide requirementId OR cropId + requiredQtyKg.' });
    }
    const plan = await planForForecast({ cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg });
    return res.json({ success: true, mode: 'forecast', ...plan });
  } catch (err) {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'Procurement plan failed' });
  }
});

module.exports = router;
