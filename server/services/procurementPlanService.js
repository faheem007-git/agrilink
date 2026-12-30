// Smart Procurement Backend MVP (Feature #2A) — read-only recommendation service.
// Constraints: no writes, no new tables, no weight/behavior changes.
// scorePair()/calculateDistance() below are verbatim copies of the logic in
// server/routes/matching.js (weights Quantity 30 / Quality 25 / Location 20 /
// Delivery 15 / Price 10, +2 reliability bonus, clamped to [40,99]).
// matching.js itself is NOT modified or imported (it exports no scorer).
const { query, get } = require('../db/database');

// Haversine formula in km
function calculateDistance(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 15; // default fallback km
  const R = 6371; // Earth radius in km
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
 * 5-Factor Rule-Based Match Scoring Helper
 * @param {Object} candidateProduce - Produce listing
 * @param {Object} requirement - Buyer procurement requirement
 */
function scorePair(candidateProduce, requirement) {
  const reqLat = requirement.delivery_lat || 16.7190;
  const reqLng = requirement.delivery_lng || 81.1090;
  const maxDist = requirement.max_distance_km || 100;
  const targetQty = requirement.quantity_kg;
  const maxPrice = requirement.max_price_per_kg;
  const targetGrade = requirement.quality_grade;
  const reqDeliveryDate = requirement.required_delivery_date ? new Date(requirement.required_delivery_date) : new Date();

  // 1. Quantity Match (30% weight)
  let quantityScore = 0;
  let quantityExplanation = '';
  if (candidateProduce.available_qty_kg >= targetQty) {
    quantityScore = 30;
    quantityExplanation = `Full quantity available (${candidateProduce.available_qty_kg.toLocaleString()} kg available vs ${targetQty.toLocaleString()} kg required)`;
  } else {
    const ratio = candidateProduce.available_qty_kg / targetQty;
    quantityScore = Math.max(5, Math.round(ratio * 30));
    quantityExplanation = `Partial quantity available (${candidateProduce.available_qty_kg.toLocaleString()} kg of ${targetQty.toLocaleString()} kg)`;
  }

  // 2. Quality Match (25% weight)
  let qualityScore = 0;
  let qualityExplanation = '';
  if (candidateProduce.quality_grade === targetGrade) {
    qualityScore = 25;
    qualityExplanation = `Exact grade match (${candidateProduce.quality_grade})`;
  } else if (candidateProduce.quality_grade === 'Grade A' && targetGrade === 'Grade B') {
    qualityScore = 25;
    qualityExplanation = `Higher quality supplied (${candidateProduce.quality_grade} exceeds requested ${targetGrade})`;
  } else {
    qualityScore = 12;
    qualityExplanation = `Alternative grade (${candidateProduce.quality_grade} vs requested ${targetGrade})`;
  }

  // 3. Location / Proximity (20% weight)
  const distanceKm = calculateDistance(candidateProduce.latitude, candidateProduce.longitude, reqLat, reqLng);
  let locationScore = 0;
  let locationExplanation = '';
  if (distanceKm <= 15) {
    locationScore = 20;
    locationExplanation = `Very close proximity (${distanceKm} km, under 15 km)`;
  } else if (distanceKm <= maxDist) {
    const distFactor = (maxDist - distanceKm) / maxDist;
    locationScore = Math.max(10, Math.round(distFactor * 20));
    locationExplanation = `Within allowable distance (${distanceKm} km of max ${maxDist} km)`;
  } else {
    locationScore = 5;
    locationExplanation = `Outside preferred radius (${distanceKm} km vs max ${maxDist} km)`;
  }

  // 4. Delivery Date / Availability (15% weight)
  let deliveryScore = 0;
  let deliveryExplanation = '';
  const availDate = candidateProduce.available_from ? new Date(candidateProduce.available_from) : new Date();
  if (availDate <= reqDeliveryDate) {
    deliveryScore = 15;
    deliveryExplanation = `Immediate stock ready for dispatch by required delivery date`;
  } else {
    deliveryScore = 7;
    deliveryExplanation = `Ready shortly after preferred date`;
  }

  // 5. Price Match (10% weight)
  let priceScore = 0;
  let priceExplanation = '';
  if (candidateProduce.expected_price_per_kg <= maxPrice) {
    const savings = maxPrice - candidateProduce.expected_price_per_kg;
    priceScore = 10;
    priceExplanation = savings > 0
      ? `Within budget: ₹${candidateProduce.expected_price_per_kg}/kg (₹${savings.toFixed(1)}/kg under ceiling)`
      : `Exact budget ceiling: ₹${candidateProduce.expected_price_per_kg}/kg`;
  } else {
    const excess = candidateProduce.expected_price_per_kg - maxPrice;
    priceScore = Math.max(2, Math.round(10 - excess * 2));
    priceExplanation = `Exceeds initial budget by ₹${excess.toFixed(1)}/kg (Negotiable)`;
  }

  const rawScore = quantityScore + qualityScore + locationScore + deliveryScore + priceScore;
  const reliabilityBonus = (candidateProduce.reliability_score >= 90) ? 2 : 0;
  const finalScore = Math.min(99, Math.max(40, rawScore + reliabilityBonus));

  return {
    finalMatchScore: finalScore,
    distanceKm,
    scoreBreakdown: {
      quantity: { score: quantityScore, max: 30, passed: quantityScore >= 25, explanation: quantityExplanation },
      quality: { score: qualityScore, max: 25, passed: qualityScore >= 20, explanation: qualityExplanation },
      location: { score: locationScore, max: 20, passed: locationScore >= 14, explanation: locationExplanation },
      delivery: { score: deliveryScore, max: 15, passed: deliveryScore >= 12, explanation: deliveryExplanation },
      price: { score: priceScore, max: 10, passed: priceScore >= 8, explanation: priceExplanation }
    }
  };
}

/**
 * Build a greedy procurement plan from score-sorted candidates.
 * Pure/read-only: never writes orders or purchase requests.
 */
function buildPlanFromCandidates(scoredCandidates, requiredQtyKg) {
  const required = Math.max(0, Math.round(Number(requiredQtyKg) || 0));
  let remaining = required;
  const lines = [];

  for (const c of scoredCandidates) {
    if (remaining <= 0) break;
    const avail = Number(c.availableQtyKg) || 0;
    if (avail <= 0) continue;
    const allocated = Math.min(remaining, avail);
    remaining -= allocated;
    lines.push({ ...c, allocatedQtyKg: Math.round(allocated) });
  }

  const allocatedKg = lines.reduce((s, l) => s + l.allocatedQtyKg, 0);
  const shortfallKg = Math.max(0, required - allocatedKg);
  const coveragePct = required > 0 ? Math.round((allocatedKg / required) * 1000) / 10 : (allocatedKg > 0 ? 100 : 0);
  const status = allocatedKg <= 0 ? 'NO_SUPPLY' : shortfallKg <= 0 ? 'FULFILLED' : 'PARTIALLY_FULFILLED';

  // FPO rollup: group allocated lines by fpo_name (display text on farmers).
  const fpoMap = {};
  for (const l of lines) {
    const key = l.fpoName || 'Independent';
    if (!fpoMap[key]) fpoMap[key] = { fpoName: key, allocatedKg: 0, lots: 0 };
    fpoMap[key].allocatedKg += l.allocatedQtyKg;
    fpoMap[key].lots += 1;
  }

  return {
    requiredQtyKg: required,
    allocatedKg,
    coveragePct,
    shortfallKg,
    status,
    lines,
    fpoRollup: Object.values(fpoMap).sort((a, b) => b.allocatedKg - a.allocatedKg)
  };
}

function toPlanLine(candidate, scoring) {
  return {
    produceId: candidate.id,
    farmerId: candidate.farmer_id,
    farmerName: candidate.farmer_name,
    fpoName: candidate.fpo_name || null,
    availableQtyKg: Number(candidate.available_qty_kg),
    allocatedQtyKg: 0, // filled by greedy pass
    expectedPricePerKg: Number(candidate.expected_price_per_kg),
    qualityGrade: candidate.quality_grade,
    distanceKm: scoring.distanceKm,
    matchScore: scoring.finalMatchScore
  };
}

async function fetchAvailableProduce(cropId, district) {
  let sql = `
    SELECT pl.*, f.name AS farmer_name, f.reliability_score, f.fpo_name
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

/**
 * Plan for the forecast workflow: cropId + requiredQtyKg (+ optional district).
 * Pseudo-requirement intentionally neutral on price/delivery so ranking is
 * driven by the real requirement fields when present; here quantity is the
 * only demand input and location defaults match scorePair() fallbacks.
 * Weights/behavior of scorePair() are unchanged.
 */
async function planForForecast({ cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg }) {
  const crop = await get(`SELECT id, name FROM crops WHERE id = ?`, [cropId]);
  if (!crop) {
    const e = new Error('Crop not found');
    e.statusCode = 404;
    throw e;
  }
  const required = parseFloat(requiredQtyKg);
  if (!required || required <= 0) {
    const e = new Error('requiredQtyKg must be a number greater than zero.');
    e.statusCode = 400;
    throw e;
  }

  const candidates = await fetchAvailableProduce(cropId, district);

  // Neutral pseudo-requirement: far-future delivery date (all lots score
  // delivery on availability, not on an invented deadline); max price defaults
  // to the highest asking price so no candidate is penalised by an invented
  // ceiling; caller may override via qualityGrade/maxPricePerKg.
  const ceiling = maxPricePerKg != null
    ? parseFloat(maxPricePerKg)
    : candidates.reduce((m, c) => Math.max(m, Number(c.expected_price_per_kg) || 0), 0) || 0;
  const pseudoRequirement = {
    quantity_kg: required,
    quality_grade: qualityGrade || 'Grade A',
    max_price_per_kg: ceiling,
    max_distance_km: 100,
    delivery_lat: 16.7190,
    delivery_lng: 81.1090,
    required_delivery_date: '2099-12-31'
  };

  const scored = candidates
    .map((c) => toPlanLine(c, scorePair(c, pseudoRequirement)))
    .sort((a, b) => b.matchScore - a.matchScore);

  return {
    crop: { id: crop.id, name: crop.name },
    district: district && district.trim() ? district.trim() : null,
    ...buildPlanFromCandidates(scored, required)
  };
}

/**
 * Plan for a concrete buyer requirement: uses the REAL requirement row for
 * scoring, so ordering is identical to GET /api/matching/requirement/:reqId.
 */
async function planForRequirement(requirementId, { district, requiredQtyKg } = {}) {
  const requirement = await get(
    `SELECT pr.*, c.name AS crop_name
     FROM procurement_requirements pr
     JOIN crops c ON pr.crop_id = c.id
     WHERE pr.id = ?`,
    [requirementId]
  );
  if (!requirement) {
    const e = new Error('Requirement not found');
    e.statusCode = 404;
    throw e;
  }
  const required = requiredQtyKg != null ? parseFloat(requiredQtyKg) : parseFloat(requirement.quantity_kg);
  if (!required || required <= 0) {
    const e = new Error('Required quantity must be greater than zero.');
    e.statusCode = 400;
    throw e;
  }

  const candidates = await fetchAvailableProduce(requirement.crop_id, district);

  const scored = candidates
    .map((c) => toPlanLine(c, scorePair(c, requirement)))
    .sort((a, b) => b.matchScore - a.matchScore);

  return {
    requirement: {
      id: requirement.id,
      cropId: requirement.crop_id,
      cropName: requirement.crop_name,
      quantityKg: Number(requirement.quantity_kg),
      qualityGrade: requirement.quality_grade,
      maxPricePerKg: Number(requirement.max_price_per_kg)
    },
    district: district && district.trim() ? district.trim() : null,
    ...buildPlanFromCandidates(scored, required)
  };
}

module.exports = { planForForecast, planForRequirement, scorePair, calculateDistance };
