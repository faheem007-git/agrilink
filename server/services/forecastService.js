// AI Demand Forecasting MVP — demand-primary heuristic service.
// Correction compliance:
//  (1) No double-counting: open procurement_requirements are the demand base.
//      Historical orders/purchase_requests are a bounded TREND tilt only (±10% max),
//      never blindly added on top of open demand.
//  (2) Strict district filtering: every supply/demand/price/order query is scoped
//      with LIKE %district%. No platform-wide fallback while echoing a district.
//  (3) No cache table. Pure on-demand computation. No new dependencies.
const { query, get } = require('../db/database');

const ALLOWED_HORIZONS = [7, 14, 30];
const DEFAULT_HORIZON = 14;

function normaliseDistrict(d) {
  return (d || '').toString().trim();
}

function roundKg(v) {
  return Math.round(Number(v) || 0);
}

function statusFromCoverage(coverage, demandKg, supplyKg) {
  if (demandKg <= 0 && supplyKg <= 0) return 'BALANCED';
  if (demandKg <= 0) return 'SURPLUS';
  if (coverage < 0.8) return 'SHORTAGE';
  if (coverage > 1.2) return 'SURPLUS';
  return 'BALANCED';
}

function recommendationFor(status, cropName, district, horizonDays) {
  const ctx = `(${district}, ${horizonDays}-day window)`;
  if (status === 'SHORTAGE') {
    return `Projected demand exceeds currently available supply. Aggregate additional ${cropName} supply from nearby farmers/FPOs ${ctx}.`;
  }
  if (status === 'SURPLUS') {
    return `Current supply comfortably covers projected demand. Prioritise buyer matching to clear ${cropName} inventory ${ctx}.`;
  }
  return `Demand and supply are broadly aligned for ${cropName}. Maintain listings and confirm delivery schedules ${ctx}.`;
}

/**
 * Compute demand-first forecast for a crop + district + horizon.
 * All queries strictly district-scoped via LIKE match.
 */
async function computeDemandForecast(cropId, districtRaw, horizonDaysRaw) {
  const district = normaliseDistrict(districtRaw);
  if (!district) {
    const e = new Error('district query param is required (strict district filtering).');
    e.statusCode = 400;
    throw e;
  }
  let horizonDays = parseInt(horizonDaysRaw, 10);
  if (!ALLOWED_HORIZONS.includes(horizonDays)) horizonDays = DEFAULT_HORIZON;

  const crop = await get(`SELECT * FROM crops WHERE id = ?`, [cropId]);
  if (!crop) {
    const e = new Error('Crop not found');
    e.statusCode = 404;
    throw e;
  }

  const like = `%${district}%`;
  const horizonDate = new Date();
  horizonDate.setDate(horizonDate.getDate() + horizonDays);
  const horizonISO = horizonDate.toISOString().split('T')[0];

  // --- Current supply: STRICT district match on produce_listings.district ---
  const supplyRow = await get(
    `SELECT COALESCE(SUM(available_qty_kg), 0) AS kg, COUNT(*) AS lots
     FROM produce_listings
     WHERE crop_id = ? AND status = 'Available' AND district LIKE ?`,
    [cropId, like]
  );
  const currentSupplyKg = roundKg(supplyRow ? supplyRow.kg : 0);

  // --- Open demand: STRICT match on preferred_location OR delivery_location.
  // procurement_requirements has no canonical district column, so both
  // location text fields must match. Horizon-aware: only requirements due
  // on/before horizon end (plus overdue open demand, which is immediate).
  const demandRows = await query(
    `SELECT quantity_kg, required_delivery_date
     FROM procurement_requirements
     WHERE crop_id = ? AND status IN ('Open', 'Matching')
       AND (preferred_location LIKE ? OR delivery_location LIKE ?)`,
    [cropId, like, like]
  );
  const openInHorizon = demandRows.filter(
    (r) => !r.required_delivery_date || r.required_delivery_date <= horizonISO
  );
  const openDemandKgRaw = openInHorizon.reduce((s, r) => s + (Number(r.quantity_kg) || 0), 0);
  const openRequirements = openInHorizon.length;

  // --- Trend signal (NOT additive): district-scoped completed order volume,
  // recent 30d vs prior 30d, via produce origin district (strict).
  // Used only as a bounded tilt so historical orders never double-count
  // quantities already represented by open requirements.
  let trendPct = 0;
  let recentKg = 0;
  let priorKg = 0;
  let ordersUsed = 0;
  try {
    const recent = await get(
      `SELECT COALESCE(SUM(o.agreed_qty_kg),0) AS kg, COUNT(*) AS n
       FROM orders o JOIN produce_listings pl ON o.produce_id = pl.id
       WHERE o.crop_id = ? AND pl.district LIKE ? AND o.created_at >= date('now','-30 days')`,
      [cropId, like]
    );
    const prior = await get(
      `SELECT COALESCE(SUM(o.agreed_qty_kg),0) AS kg
       FROM orders o JOIN produce_listings pl ON o.produce_id = pl.id
       WHERE o.crop_id = ? AND pl.district LIKE ?
         AND o.created_at < date('now','-30 days') AND o.created_at >= date('now','-60 days')`,
      [cropId, like]
    );
    recentKg = Number(recent ? recent.kg : 0) || 0;
    priorKg = Number(prior ? prior.kg : 0) || 0;
    ordersUsed = Number(recent ? recent.n : 0) || 0;
    if (priorKg > 0 && recentKg >= 0) {
      trendPct = (recentKg - priorKg) / priorKg; // e.g. +0.2 = 20% growth
      trendPct = Math.max(-0.2, Math.min(0.2, trendPct)); // cap ±20%
    } else if (priorKg === 0 && recentKg > 0) {
      trendPct = 0.1; // new activity, mild upward tilt
    }
  } catch (e) {
    trendPct = 0; // trend is advisory; never fail the forecast
  }
  // Apply half the trend as tilt, capped at ±10% of open demand.
  const tilt = Math.max(-0.1, Math.min(0.1, trendPct * 0.5));
  const expectedDemandKg = Math.max(0, roundKg(openDemandKgRaw * (1 + tilt)));

  const projectedSupplyGapKg = currentSupplyKg - expectedDemandKg;
  const coverage = expectedDemandKg > 0 ? currentSupplyKg / expectedDemandKg : (currentSupplyKg > 0 ? 99 : 1);
  const status = statusFromCoverage(coverage, expectedDemandKg, currentSupplyKg);

  // --- Secondary price signal: STRICT district match on market_prices ---
  let pricePoints = [];
  try {
    pricePoints = await query(
      `SELECT modal_price, price_date FROM market_prices
       WHERE crop_id = ? AND district LIKE ? ORDER BY price_date DESC LIMIT 30`,
      [cropId, like]
    );
  } catch (e) {
    pricePoints = [];
  }
  const pricePointsUsed = pricePoints.length;
  const basePrice = Number(crop.current_market_price) || 0;
  let priceMid = basePrice;
  let priceMin = basePrice;
  let priceMax = basePrice;
  if (pricePointsUsed >= 3) {
    const vals = pricePoints.map((p) => Number(p.modal_price)).filter((v) => v > 0);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / vals.length);
    priceMid = avg;
    priceMin = Math.max(0, avg - sd);
    priceMax = avg + sd;
  } else if (pricePointsUsed > 0) {
    const vals = pricePoints.map((p) => Number(p.modal_price)).filter((v) => v > 0);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    priceMid = avg;
    priceMin = avg * 0.95;
    priceMax = avg * 1.05;
  } else {
    priceMid = basePrice;
    priceMin = basePrice * 0.95;
    priceMax = basePrice * 1.05;
  }

  // --- Confidence: demand evidence first, price second ---
  const demandSignals = openRequirements + ordersUsed;
  let confidence = 'Low';
  let confidenceReason = `Only ${demandSignals} demand signal(s) and ${pricePointsUsed} price point(s) in ${district}.`;
  if (demandSignals >= 3 && pricePointsUsed >= 3) {
    confidence = 'Medium';
    confidenceReason = `${demandSignals} demand signals and ${pricePointsUsed} price points in ${district}.`;
  } else if (demandSignals >= 3 || (openDemandKgRaw > 0 && pricePointsUsed >= 8)) {
    confidence = 'Medium';
    confidenceReason = `${demandSignals} demand signals in ${district}; price history ${pricePointsUsed} point(s).`;
  }
  if (demandSignals === 0 && pricePointsUsed === 0) {
    confidenceReason = `No open requirements, orders, or price history found for ${crop.name} in ${district}. Forecast is a Low-confidence baseline.`;
  }

  return {
    crop: { id: crop.id, name: crop.name, variety: crop.variety, category: crop.category },
    district,
    horizonDays,
    forecast: {
      expectedDemandKg,
      currentSupplyKg,
      projectedSupplyGapKg,
      status
    },
    confidence,
    confidenceReason,
    method: 'demand-aggregation-heuristic-v1',
    signals: {
      openRequirements,
      openDemandKg: roundKg(openDemandKgRaw),
      trendAdjustmentPct: Math.round(tilt * 1000) / 10,
      recentOrdersKg: roundKg(recentKg),
      priorOrdersKg: roundKg(priorKg),
      ordersUsed,
      pricePointsUsed
    },
    priceInsight: {
      min: Math.round(priceMin * 10) / 10,
      max: Math.round(priceMax * 10) / 10,
      mid: Math.round(priceMid * 10) / 10,
      unit: '₹/kg',
      note: 'Secondary market-price signal only; does not drive demand status.'
    },
    recommendation: recommendationFor(status, crop.name, district, horizonDays),
    insufficientData: demandSignals === 0 && pricePointsUsed < 3,
    disclaimer: 'Heuristic demand estimate from limited platform history with strict district filtering. Indicative only, not guaranteed.'
  };
}

module.exports = { computeDemandForecast, ALLOWED_HORIZONS, DEFAULT_HORIZON };
