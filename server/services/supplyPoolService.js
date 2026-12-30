// Smart Supply Aggregation / Supply Pools (Feature 4B) — read-only layer.
// Deterministic "computed supply aggregation" (NOT AI/ML): groups currently
// AVAILABLE produce lots by normalized fpo_name. There is no FPO table; the
// grouping key is the free-text farmers.fpo_name field, so pools are
// name-grouped planning conveniences, NOT verified/registered membership.
// No writes, no new tables, no new dependencies, no external APIs.
// Privacy: per-line output carries only farmerId/farmerName/district plus
// supply fields (mirrors what /api/matching already exposes publicly).
// Precise per-lot coordinates are used server-side for centroid/spread only
// and are never returned per line; no phone/email is ever selected.
const { query, get } = require('../db/database');

const INDEPENDENT_POOL_NAME = 'Independent Producers';

// Haversine formula in km (same deterministic form used across the codebase).
function haversineKm(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * normalizePoolName() — trim, collapse inner whitespace runs, case-fold.
 * Null/empty maps to INDEPENDENT_POOL_NAME. "Godavari FPO", " godavari fpo "
 * and "GODAVARI FPO" therefore group together.
 */
function normalizePoolName(raw) {
  const cleaned = (raw == null ? '' : String(raw)).trim().replace(/\s+/g, ' ').toLowerCase();
  return cleaned || INDEPENDENT_POOL_NAME.toLowerCase();
}

function displayPoolName(normalized) {
  if (normalized === INDEPENDENT_POOL_NAME.toLowerCase()) return INDEPENDENT_POOL_NAME;
  return normalized;
}

// URL-safe, decodable grouping identity (no persistence needed for detail).
function encodePoolKey(normalized) {
  return Buffer.from(normalized, 'utf8').toString('base64url');
}

function decodePoolKey(poolKey) {
  const normalized = Buffer.from(String(poolKey), 'base64url').toString('utf8').trim().toLowerCase();
  if (!normalized) {
    const e = new Error('Invalid pool key.');
    e.statusCode = 400;
    throw e;
  }
  return normalized;
}

/**
 * calculateWeightedAveragePrice() — quantity-weighted mean over lots that
 * have a positive price and quantity. Lots missing price data are excluded
 * from numerator AND denominator (never invented). Returns null when no
 * priced quantity exists. Rounded to 2 decimals.
 */
function calculateWeightedAveragePrice(lots) {
  let valueSum = 0;
  let qtySum = 0;
  for (const l of lots) {
    const qty = Number(l.availableQtyKg) || 0;
    const price = Number(l.expectedPricePerKg);
    if (qty > 0 && price > 0) {
      valueSum += qty * price;
      qtySum += qty;
    }
  }
  if (qtySum <= 0) return null;
  return Math.round((valueSum / qtySum) * 100) / 100;
}

/**
 * calculateGradeMix() — per-grade { lots, quantityKg } from actual data.
 */
function calculateGradeMix(lots) {
  const mix = {};
  for (const l of lots) {
    const grade = l.qualityGrade || 'Unspecified';
    if (!mix[grade]) mix[grade] = { lots: 0, quantityKg: 0 };
    mix[grade].lots += 1;
    mix[grade].quantityKg += Number(l.availableQtyKg) || 0;
  }
  return mix;
}

/**
 * calculateCentroid() — mean of lots with known coordinates (produce
 * listing first, farm registry fallback — resolved by the fetcher).
 * Returns nulls when no coordinates exist (never invented).
 */
function calculateCentroid(lots) {
  const pts = lots.filter((l) => l.latitude != null && l.longitude != null);
  if (pts.length === 0) return { centroidLat: null, centroidLng: null };
  return {
    centroidLat: pts.reduce((s, l) => s + Number(l.latitude), 0) / pts.length,
    centroidLng: pts.reduce((s, l) => s + Number(l.longitude), 0) / pts.length
  };
}

/**
 * calculateSpread() — maximum Haversine distance from the centroid to any
 * lot with coordinates. Null when no coordinates exist.
 */
function calculateSpread(lots, centroidLat, centroidLng) {
  if (centroidLat == null || centroidLng == null) return null;
  let max = null;
  for (const l of lots) {
    if (l.latitude == null || l.longitude == null) continue;
    const d = haversineKm(centroidLat, centroidLng, Number(l.latitude), Number(l.longitude));
    if (d != null && (max == null || d > max)) max = d;
  }
  return max;
}

/**
 * buildSupplyPools() — pure grouping over lot rows. Defensive filter keeps
 * only AVAILABLE lots with positive quantity (mirrors the SQL filter so the
 * helper is unit-testable and safe regardless of caller).
 * Row shape expected: { produceId, farmerId, farmerName, fpoName,
 * availableQtyKg, expectedPricePerKg, qualityGrade, district, latitude,
 * longitude, harvestDate, availableFrom, availableUntil,
 * verificationStatus, status }.
 */
function buildSupplyPools(rows, { crop, district } = {}) {
  const eligible = (rows || []).filter(
    (r) => r && r.status === 'Available' && (Number(r.availableQtyKg) || 0) > 0
  );

  const groups = new Map();
  for (const r of eligible) {
    const key = normalizePoolName(r.fpoName);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const pools = [];
  for (const [key, members] of groups) {
    // Display name: trimmed variant holding the most pooled quantity
    // (tie: lexicographic). Independent bucket keeps its fixed label.
    let display = displayPoolName(key);
    if (key !== INDEPENDENT_POOL_NAME.toLowerCase()) {
      const variantQty = {};
      for (const m of members) {
        const v = String(m.fpoName || '').trim();
        if (!v) continue;
        variantQty[v] = (variantQty[v] || 0) + (Number(m.availableQtyKg) || 0);
      }
      const best = Object.entries(variantQty).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
      if (best) display = best[0];
    }

    const farmerSet = new Set(members.map((m) => m.farmerId));
    const totalAvailableKg = Math.round(members.reduce((s, m) => s + (Number(m.availableQtyKg) || 0), 0));
    const { centroidLat, centroidLng } = calculateCentroid(members);

    // Dominant district (mode, tie: lexicographic); echoes the strict filter
    // when one was applied.
    const distCount = {};
    for (const m of members) {
      const d = m.district || 'Unknown';
      distCount[d] = (distCount[d] || 0) + 1;
    }
    const poolDistrict = district && district.trim()
      ? district.trim()
      : Object.entries(distCount).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];

    const dates = members.map((m) => m.availableFrom).filter(Boolean).sort();

    pools.push({
      poolKey: encodePoolKey(key),
      fpoName: key === INDEPENDENT_POOL_NAME.toLowerCase() ? INDEPENDENT_POOL_NAME : display,
      district: poolDistrict,
      crop: crop ? { id: crop.id, name: crop.name } : null,
      totalAvailableKg,
      farmerCount: farmerSet.size,
      lotCount: members.length,
      avgPricePerKg: calculateWeightedAveragePrice(members),
      gradeMix: calculateGradeMix(members),
      centroidLat: centroidLat != null ? Math.round(centroidLat * 10000) / 10000 : null,
      centroidLng: centroidLng != null ? Math.round(centroidLng * 10000) / 10000 : null,
      spreadKm: calculateSpread(members, centroidLat, centroidLng),
      earliestAvailableFrom: dates.length > 0 ? dates[0] : null,
      lines: members.map((m) => ({
        produceId: m.produceId,
        farmerId: m.farmerId,
        farmerName: m.farmerName,
        fpoName: (m.fpoName == null || String(m.fpoName).trim() === '') ? null : String(m.fpoName).trim(),
        availableQtyKg: Number(m.availableQtyKg),
        expectedPricePerKg: m.expectedPricePerKg != null ? Number(m.expectedPricePerKg) : null,
        qualityGrade: m.qualityGrade,
        district: m.district,
        harvestDate: m.harvestDate || null,
        availableFrom: m.availableFrom || null,
        availableUntil: m.availableUntil || null,
        verificationStatus: m.verificationStatus || null
      }))
    });
  }

  pools.sort((a, b) => b.totalAvailableKg - a.totalAvailableKg);
  return pools;
}

// Single round-trip fetch (no N+1): one query joins farmers plus one
// correlated farm-coordinate lookup per farmer row. Status/qty filtered in
// SQL; buildSupplyPools re-checks defensively.
async function fetchPoolRows(cropId, district) {
  let sql = `
    SELECT pl.id AS produceId, pl.farmer_id AS farmerId,
           f.name AS farmerName, f.fpo_name AS fpoName,
           pl.available_qty_kg AS availableQtyKg,
           pl.expected_price_per_kg AS expectedPricePerKg,
           pl.quality_grade AS qualityGrade, pl.district AS district,
           COALESCE(pl.latitude,
             (SELECT latitude FROM farms WHERE farmer_id = f.id ORDER BY area_acres DESC LIMIT 1)
           ) AS latitude,
           COALESCE(pl.longitude,
             (SELECT longitude FROM farms WHERE farmer_id = f.id ORDER BY area_acres DESC LIMIT 1)
           ) AS longitude,
           pl.harvest_date AS harvestDate, pl.available_from AS availableFrom,
           pl.available_until AS availableUntil,
           pl.verification_status AS verificationStatus, pl.status AS status
    FROM produce_listings pl
    JOIN farmers f ON pl.farmer_id = f.id
    WHERE pl.crop_id = ? AND pl.status = 'Available' AND pl.available_qty_kg > 0
  `;
  const params = [cropId];
  if (district && district.trim()) {
    sql += ` AND pl.district LIKE ?`;
    params.push(`%${district.trim()}%`);
  }
  sql += ` ORDER BY pl.available_qty_kg DESC`;
  return query(sql, params);
}

async function getSupplyPools({ cropId, district }) {
  if (!cropId) {
    const e = new Error('cropId query param is required.');
    e.statusCode = 400;
    throw e;
  }
  const crop = await get(`SELECT id, name FROM crops WHERE id = ?`, [cropId]);
  if (!crop) {
    const e = new Error('Crop not found');
    e.statusCode = 404;
    throw e;
  }
  const rows = await fetchPoolRows(cropId, district);
  const pools = buildSupplyPools(rows, { crop, district });
  const farmerSet = new Set();
  for (const p of pools) for (const l of p.lines) farmerSet.add(l.farmerId);
  return {
    success: true,
    mode: 'supply-pool-aggregation',
    crop: { id: crop.id, name: crop.name },
    district: district && district.trim() ? district.trim() : null,
    poolCount: pools.length,
    totalAvailableKg: pools.reduce((s, p) => s + p.totalAvailableKg, 0),
    totalFarmers: farmerSet.size,
    totalLots: pools.reduce((s, p) => s + p.lotCount, 0),
    pools,
    method: 'computed-supply-aggregation-v1',
    groupingNote: 'Pools group currently Available lots by normalized farmers.fpo_name (trimmed, case-folded); null/empty maps to "Independent Producers". This is name-based grouping, not verified FPO membership.',
    disclaimer: 'Computed from current available supply only. Quantities change as listings sell or update; no reservations are held. Geographic values are estimates.'
  };
}

async function getSupplyPoolDetail({ cropId, district, poolKey }) {
  decodePoolKey(poolKey); // validates key shape (throws 400 when empty)
  const full = await getSupplyPools({ cropId, district });
  const pool = full.pools.find((p) => p.poolKey === poolKey);
  if (!pool) {
    const e = new Error('Supply pool not found for this crop and district.');
    e.statusCode = 404;
    throw e;
  }
  return {
    success: true,
    mode: 'supply-pool-aggregation',
    crop: full.crop,
    district: full.district,
    pool,
    method: full.method,
    groupingNote: full.groupingNote,
    disclaimer: full.disclaimer
  };
}

module.exports = {
  INDEPENDENT_POOL_NAME,
  normalizePoolName,
  buildSupplyPools,
  calculateWeightedAveragePrice,
  calculateGradeMix,
  calculateCentroid,
  calculateSpread,
  encodePoolKey,
  decodePoolKey,
  getSupplyPools,
  getSupplyPoolDetail,
  haversineKm
};
