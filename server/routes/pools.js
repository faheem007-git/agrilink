// Supply Pools (Feature 4B) — read-only computed aggregation endpoint.
// Groups currently AVAILABLE lots by normalized fpo_name. No persistence,
// no orders, no membership changes. Public GET, consistent with the existing
// matching/forecast read endpoints; exposes only farmerId/farmerName/district
// plus supply fields already public via /api/matching (no phone, email, or
// per-lot precise coordinates).
const express = require('express');
const router = express.Router();
const { getSupplyPools, getSupplyPoolDetail } = require('../services/supplyPoolService');

// GET /api/pools?cropId=...[&district=...]
router.get('/', async (req, res) => {
  try {
    const { cropId, district } = req.query;
    const result = await getSupplyPools({ cropId, district });
    res.json(result);
  } catch (err) {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'Supply pools failed' });
  }
});

// GET /api/pools/:poolKey?cropId=...[&district=...]
// poolKey is the base64url grouping identity returned by GET /api/pools.
router.get('/:poolKey', async (req, res) => {
  try {
    const { cropId, district } = req.query;
    const result = await getSupplyPoolDetail({ cropId, district, poolKey: req.params.poolKey });
    res.json(result);
  } catch (err) {
    const code = err.statusCode || 500;
    res.status(code).json({ error: err.message || 'Supply pool detail failed' });
  }
});

module.exports = router;
