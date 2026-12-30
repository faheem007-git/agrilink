// AI Demand Forecasting MVP — read-only demand-first endpoints.
// No auth required for GET (same posture as /api/crops). No writes.
const express = require('express');
const router = express.Router();
const { query } = require('../db/database');
const { computeDemandForecast } = require('../services/forecastService');

// GET /api/forecast/demand?cropId=&district=&horizonDays=7|14|30
router.get('/demand', async (req, res) => {
  try {
    const { cropId, district, horizonDays } = req.query;
    if (!cropId) return res.status(400).json({ error: 'cropId query param is required.' });
    if (!district || !district.trim()) {
      return res.status(400).json({ error: 'district query param is required (strict district filtering).' });
    }
    const result = await computeDemandForecast(cropId, district, horizonDays);
    res.json({ success: true, ...result });
  } catch (err) {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'Forecast failed' });
  }
});

// GET /api/forecast/crops-summary?district=&horizonDays=
router.get('/crops-summary', async (req, res) => {
  try {
    const { district, horizonDays } = req.query;
    if (!district || !district.trim()) {
      return res.status(400).json({ error: 'district query param is required (strict district filtering).' });
    }
    const crops = await query(`SELECT id FROM crops ORDER BY name ASC`);
    const items = [];
    for (const c of crops) {
      try {
        const r = await computeDemandForecast(c.id, district, horizonDays);
        items.push({
          cropId: r.crop.id,
          cropName: r.crop.name,
          forecast: r.forecast,
          confidence: r.confidence,
          insufficientData: r.insufficientData
        });
      } catch (e) {
        // Skip crops that fail individually; never fail the whole summary.
      }
    }
    res.json({ success: true, district: district.trim(), items });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Summary failed' });
  }
});

module.exports = router;
