// Smart Logistics Planner (Feature 3B) — read-only recommendation endpoint.
// Creates no orders, deliveries, or database records. Public GET, consistent
// with the existing matching/forecast read endpoints; exposes only supplier
// names and coarse district already public via /api/matching (no contact or
// private farmer data).
const express = require('express');
const router = express.Router();
const { logisticsForForecast, logisticsForRequirement } = require('../services/logisticsPlanService');

// GET /api/logistics/plan?requirementId=...
// GET /api/logistics/plan?cropId=...&requiredQtyKg=...[&district=...][&vehicleCapacityKg=...]
//   [&produceIds=prod_1,prod_3][&deliveryLat=...&deliveryLng=...&deliveryName=...]
//   [&qualityGrade=...&maxPricePerKg=...]
router.get('/plan', async (req, res) => {
  try {
    const {
      requirementId, cropId, district, requiredQtyKg,
      vehicleCapacityKg, produceIds,
      deliveryLat, deliveryLng, deliveryName,
      qualityGrade, maxPricePerKg
    } = req.query;

    const produceIdList = produceIds
      ? String(produceIds).split(',').map((s) => s.trim()).filter(Boolean)
      : null;

    if (requirementId) {
      const plan = await logisticsForRequirement({
        requirementId, district, requiredQtyKg,
        produceIds: produceIdList, vehicleCapacityKg,
        deliveryLat, deliveryLng, deliveryName
      });
      return res.json({ ...plan });
    }

    if (!cropId) {
      return res.status(400).json({ error: 'Provide requirementId OR cropId + requiredQtyKg.' });
    }
    const plan = await logisticsForForecast({
      cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg,
      produceIds: produceIdList, deliveryLat, deliveryLng, deliveryName,
      vehicleCapacityKg
    });
    return res.json({ ...plan });
  } catch (err) {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'Logistics plan failed' });
  }
});

module.exports = router;
