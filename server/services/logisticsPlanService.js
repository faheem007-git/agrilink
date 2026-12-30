// Smart Logistics Planner Backend (Features 3B + 3B.1) — read-only layer.
// 3B: deterministic nearest-stop planning. 3B.1: AI-ASSISTED multi-constraint
// route optimization — an explainable heuristic optimizer, NOT a trained ML
// model. It generates several deterministic candidate sequences, scores them
// with explainable optimization weights, and selects the lowest-cost feasible
// route. Procurement allocations are received unchanged and never recalculated.
// Constraints: no writes, no new tables, no new dependencies, no external APIs.
// Distance is a deterministic Haversine "estimated geographic distance"
// (straight-line estimate), never presented as road-network distance.
const { query, get } = require('../db/database');
const { planForForecast, planForRequirement } = require('./procurementPlanService');

const DEFAULT_VEHICLE_CAPACITY_KG = 10000;

// Explainable optimization weights (heuristic, NOT learned from ML training).
// Lower total cost represents a better route.
const OPTIMIZATION_WEIGHTS = {
  distance: 0.50,
  capacity: 0.20,
  stops: 0.15,
  load: 0.10,
  feasibility: 0.05
};

// Haversine formula in km (same deterministic form used across the codebase).
function haversineKm(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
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

function round1(v) {
  return Math.round((Number(v) || 0) * 10) / 10;
}

function round3(v) {
  return Math.round((Number(v) || 0) * 1000) / 1000;
}

// Resolve stop coordinates: produce listing lat/lng first, then the supplying
// farmer's registered farm coordinates as fallback. Returns null coords only
// when neither exists (stop is then sequenced last, distance flagged unknown).
async function resolveStopCoords(line) {
  const pl = await get(
    `SELECT latitude, longitude, district FROM produce_listings WHERE id = ?`,
    [line.produceId]
  );
  if (pl && pl.latitude != null && pl.longitude != null) {
    return { latitude: Number(pl.latitude), longitude: Number(pl.longitude), source: 'produce-listing' };
  }
  const farm = await get(
    `SELECT latitude, longitude FROM farms WHERE farmer_id = ? ORDER BY area_acres DESC LIMIT 1`,
    [line.farmerId]
  );
  if (farm && farm.latitude != null && farm.longitude != null) {
    return { latitude: Number(farm.latitude), longitude: Number(farm.longitude), source: 'farm-registry' };
  }
  return { latitude: null, longitude: null, source: 'unknown' };
}

function byProduceId(a, b) {
  return String(a.produceId).localeCompare(String(b.produceId));
}

function nearestTo(point, stops) {
  return [...stops].sort((a, b) => {
    const da = haversineKm(point.latitude, point.longitude, a.latitude, a.longitude);
    const db = haversineKm(point.latitude, point.longitude, b.latitude, b.longitude);
    return da - db || byProduceId(a, b);
  });
}

// Greedy nearest-neighbor walk from an explicit starting stop (known coords
// only). Deterministic via produceId tiebreaks.
function nearestNeighbourFrom(start, others) {
  const ordered = [start];
  const remaining = [...others];
  while (remaining.length > 0) {
    const cur = ordered[ordered.length - 1];
    remaining.sort((a, b) => {
      const da = haversineKm(cur.latitude, cur.longitude, a.latitude, a.longitude);
      const db = haversineKm(cur.latitude, cur.longitude, b.latitude, b.longitude);
      return da - db || byProduceId(a, b);
    });
    ordered.push(remaining.shift());
  }
  return ordered;
}

function centroid(stops) {
  return {
    latitude: stops.reduce((s, x) => s + x.latitude, 0) / stops.length,
    longitude: stops.reduce((s, x) => s + x.longitude, 0) / stops.length
  };
}

/**
 * generateCandidateRoutes() — deterministic candidate collection sequences.
 * Strategies: nearest-to-destination-first, farthest-to-destination-first,
 * nearest-neighbor-from-first-candidate, reverse-nearest-neighbor,
 * quantity-priority, plus best-of-exhaustive-permutations for <=6 stops.
 * No randomness. Stops without coordinates always trail in produceId order.
 */
function generateCandidateRoutes(stops, destination) {
  const known = stops.filter((s) => s.latitude != null);
  const unknown = stops.filter((s) => s.latitude == null).sort(byProduceId);
  const anchor = destination && destination.latitude != null ? destination : (known.length > 0 ? centroid(known) : null);

  const candidates = [];
  const push = (strategy, order) => {
    const full = [...order, ...unknown];
    const key = full.map((s) => s.produceId).join('|');
    if (!candidates.some((c) => c.key === key)) {
      candidates.push({ strategy, order: full, key });
    }
  };

  if (known.length === 0) {
    push('allocation-order (no coordinates available)', [...unknown]);
    return candidates;
  }

  // A. Nearest-to-destination-first: NN walk starting at the stop nearest anchor.
  const byAnchor = nearestTo(anchor, known);
  push('nearest-to-destination-first', nearestNeighbourFrom(byAnchor[0], byAnchor.slice(1)));

  // B. Farthest-to-destination-first: NN walk starting at the farthest stop.
  const farthest = [...byAnchor].pop();
  push('farthest-to-destination-first', nearestNeighbourFrom(farthest, known.filter((s) => s !== farthest)));

  // C. Nearest-neighbor-from-first-candidate: NN walk starting at the first
  // stop in procurement allocation (plan-score) order.
  const allocFirst = [...known].sort((a, b) =>
    (stops.indexOf(a) - stops.indexOf(b)) || byProduceId(a, b)
  )[0];
  push('nearest-neighbor-from-first-candidate', nearestNeighbourFrom(allocFirst, known.filter((s) => s !== allocFirst)));

  // D. Reverse of the nearest-neighbor route (strategy A reversed).
  push('reverse-nearest-neighbor', [...candidates[0].order.filter((s) => s.latitude != null)].reverse());

  // E. Quantity-priority: larger allocated lots first (capacity respected later
  // by sequential vehicle chunking).
  push('quantity-priority', [...known].sort((a, b) =>
    (Number(b.allocatedQtyKg) || 0) - (Number(a.allocatedQtyKg) || 0) || byProduceId(a, b)
  ));

  // Exhaustive permutations for small stop counts (bounded: <=6 stops, <=720
  // orders). Evaluated internally; only the best joins the candidate list.
  if (known.length >= 2 && known.length <= 6) {
    const sorted = [...known].sort(byProduceId);
    let best = null;
    let bestDist = Infinity;
    const permute = (arr, prefix) => {
      if (arr.length === 0) {
        const d = calculateRouteDistance(prefix, destination).totalDistanceKm;
        if (d < bestDist) {
          bestDist = d;
          best = [...prefix];
        }
        return;
      }
      for (let i = 0; i < arr.length; i++) {
        permute([...arr.slice(0, i), ...arr.slice(i + 1)], [...prefix, arr[i]]);
      }
    };
    permute(sorted, []);
    if (best) push('exhaustive-best (up to 6 stops)', best);
  }

  return candidates;
}

/**
 * calculateRouteDistance() — estimated geographic (Haversine straight-line)
 * distance for a stop order: collection legs plus the final destination leg
 * when destination coordinates exist. Unknown-coordinate legs are counted,
 * not invented.
 */
function calculateRouteDistance(order, destination) {
  let collectionKm = 0;
  let unknownLegs = 0;
  let prev = null;
  for (const s of order) {
    if (prev) {
      const d = (prev.latitude != null && s.latitude != null)
        ? haversineKm(prev.latitude, prev.longitude, s.latitude, s.longitude)
        : null;
      if (d == null) unknownLegs += 1;
      else collectionKm = round1(collectionKm + d);
    }
    prev = s;
  }
  let destLeg = null;
  const last = order[order.length - 1];
  if (destination && destination.latitude != null && last && last.latitude != null) {
    destLeg = haversineKm(last.latitude, last.longitude, destination.latitude, destination.longitude);
  }
  return {
    collectionKm,
    destLegKm: destLeg,
    totalDistanceKm: round1(collectionKm + (destLeg != null ? destLeg : 0)),
    unknownLegs
  };
}

/**
 * Split the ordered stops into vehicles of at most capacityKg.
 * A single stop whose allocation exceeds capacity is split across consecutive
 * vehicles (flagged splitAcrossVehicles) instead of overloading one vehicle.
 */
function chunkIntoVehicles(orderedStops, capacityKg) {
  const vehicles = [];
  let current = null;

  const openVehicle = () => {
    current = { stops: [], loadKg: 0 };
    vehicles.push(current);
  };
  openVehicle();

  for (const stop of orderedStops) {
    let qtyLeft = stop.allocatedQtyKg;
    let firstChunk = true;
    while (qtyLeft > 0) {
      const room = capacityKg - current.loadKg;
      if (room <= 0) {
        openVehicle();
        continue;
      }
      const take = Math.min(room, qtyLeft);
      current.stops.push({ ...stop, loadKg: take, splitAcrossVehicles: !firstChunk || take < stop.allocatedQtyKg && qtyLeft > take });
      current.loadKg += take;
      qtyLeft -= take;
      firstChunk = false;
      if (qtyLeft > 0) openVehicle();
    }
  }
  return vehicles.filter((v) => v.stops.length > 0);
}

/**
 * scoreRoute() — normalized weighted cost for one candidate order.
 * Lower cost is better. Weights are explainable heuristic weights, NOT
 * learned from ML training. Normalization denominators come from the
 * candidate set so the score is deterministic for a given input.
 */
function scoreRoute(order, destination, capacityKg, norms) {
  const dist = calculateRouteDistance(order, destination);
  const chunked = chunkIntoVehicles(order, capacityKg);
  const vehicleCount = chunked.length;
  const totalLoad = chunked.reduce((s, v) => s + v.loadKg, 0);
  const avgUtil = vehicleCount > 0 ? (totalLoad / (vehicleCount * capacityKg)) : 0;
  const splits = chunked.reduce((s, v) => s + v.stops.filter((x) => x.splitAcrossVehicles).length, 0);

  const normDist = norms.maxDist > 0 ? dist.totalDistanceKm / norms.maxDist : 0;
  const capacityCost = 1 - Math.min(1, avgUtil);
  const normStops = norms.maxStops > 0 ? order.length / norms.maxStops : 0;
  const normLoad = norms.maxLoad > 0 ? 1 - (totalLoad / norms.maxLoad) : 0;
  const feasibilityCost = order.length > 0 ? (splits + dist.unknownLegs) / order.length : 0;

  const w = OPTIMIZATION_WEIGHTS;
  const score = round3(
    w.distance * normDist +
    w.capacity * capacityCost +
    w.stops * normStops +
    w.load * normLoad +
    w.feasibility * feasibilityCost
  );

  return {
    totalDistanceKm: dist.totalDistanceKm,
    collectionKm: dist.collectionKm,
    destLegKm: dist.destLegKm,
    unknownLegs: dist.unknownLegs,
    vehicleCount,
    utilizationPct: round1(avgUtil * 100),
    pickupStops: order.length,
    oversizeSplits: splits,
    feasible: splits === 0 && dist.unknownLegs === 0,
    score,
    scoreBreakdown: {
      distance: round3(w.distance * normDist),
      capacity: round3(w.capacity * capacityCost),
      stops: round3(w.stops * normStops),
      load: round3(w.load * normLoad),
      feasibility: round3(w.feasibility * feasibilityCost)
    }
  };
}

/**
 * evaluateCandidate() — full evaluation record for one candidate strategy.
 */
function evaluateCandidate(candidate, destination, capacityKg, norms) {
  const scored = scoreRoute(candidate.order, destination, capacityKg, norms);
  return {
    strategy: candidate.strategy,
    order: candidate.order,
    ...scored
  };
}

/**
 * selectBestRoute() — lowest score wins; deterministic tiebreaks (fewer
 * vehicles, shorter distance, strategy name) so the same input always yields
 * the same selected route.
 */
function selectBestRoute(evaluations) {
  return [...evaluations].sort((a, b) =>
    a.score - b.score ||
    a.vehicleCount - b.vehicleCount ||
    a.totalDistanceKm - b.totalDistanceKm ||
    String(a.strategy).localeCompare(String(b.strategy))
  )[0];
}

// Build the per-vehicle output (existing 3B response shape, unchanged) from a
// winning stop order.
function buildVehicles(orderedStops, capacityKg, destination) {
  const chunked = chunkIntoVehicles(orderedStops, capacityKg);
  return chunked.map((v, vi) => {
    let cumulative = 0;
    let prev = null;
    const outStops = v.stops.map((s, si) => {
      let d = null;
      if (prev && prev.latitude != null && s.latitude != null) {
        d = haversineKm(prev.latitude, prev.longitude, s.latitude, s.longitude);
        cumulative = round1(cumulative + d);
      }
      const out = {
        sequence: si + 1,
        produceId: s.produceId,
        farmerId: s.farmerId,
        farmerName: s.farmerName,
        fpoName: s.fpoName || null,
        allocatedQtyKg: s.loadKg,
        distanceFromPreviousKm: d,
        cumulativeDistanceKm: cumulative
      };
      if (s.splitAcrossVehicles) out.splitAcrossVehicles = true;
      if (s.latitude == null) out.coordinatesUnknown = true;
      prev = s;
      return out;
    });
    const collectionKm = cumulative;
    const last = v.stops[v.stops.length - 1];
    const destLeg = destination && destination.latitude != null && last && last.latitude != null
      ? haversineKm(last.latitude, last.longitude, destination.latitude, destination.longitude)
      : null;
    return {
      vehicleNumber: `Recommended Vehicle ${vi + 1}`,
      capacityKg,
      loadKg: v.loadKg,
      utilizationPct: round1((v.loadKg / capacityKg) * 100),
      stops: outStops,
      destination: destination ? { ...destination } : null,
      estimatedCollectionDistanceKm: collectionKm,
      estimatedTotalDistanceKm: destLeg != null ? round1(collectionKm + destLeg) : collectionKm
    };
  });
}

function emptyOptimization(reason) {
  return {
    method: 'multi-constraint-explainable-optimization-v1',
    selectedStrategy: null,
    candidateCount: 0,
    objective: 'minimize estimated geographic distance while maintaining feasible capacity and efficient collection',
    weights: { ...OPTIMIZATION_WEIGHTS },
    weightsNote: 'Explainable optimization weights (heuristic, not learned from ML training).',
    destinationAvailable: false,
    explanation: [reason]
  };
}

async function planLogistics({ mode, plan, destination, vehicleCapacityKg }) {
  const capacity = vehicleCapacityKg != null ? parseFloat(vehicleCapacityKg) : DEFAULT_VEHICLE_CAPACITY_KG;
  if (!capacity || capacity <= 0) {
    const e = new Error('vehicleCapacityKg must be a number greater than zero when supplied.');
    e.statusCode = 400;
    throw e;
  }
  const destinationAvailable = !!(destination && destination.latitude != null && destination.longitude != null);

  if (!plan.lines || plan.lines.length === 0) {
    return {
      success: true,
      mode: 'logistics-recommendation',
      status: 'NO_SUPPLY',
      crop: plan.crop || null,
      requirement: plan.requirement || null,
      district: plan.district || null,
      requiredQtyKg: plan.requiredQtyKg,
      vehicleCapacityKg: capacity,
      totalAllocatedKg: 0,
      shortfallKg: plan.requiredQtyKg,
      coveragePct: 0,
      vehicleCount: 0,
      vehicles: [],
      summary: { pickupStops: 0, vehiclesRequired: 0, totalLoadKg: 0, vehicleUtilizationPct: 0 },
      optimization: emptyOptimization('No eligible supplier stops: nothing to optimize.'),
      routeComparison: [],
      selectedRoute: null,
      destinationAvailable,
      method: 'nearest-feasible-stop heuristic + Haversine geographic distance',
      disclaimer: 'Route distance is an estimated geographic distance and not live road-network distance.'
    };
  }

  // Attach coordinates to each allocated line (allocations untouched).
  const stops = [];
  for (const line of plan.lines) {
    const coords = await resolveStopCoords(line);
    stops.push({ ...line, ...coords });
  }

  // Multi-candidate optimization: generate, score, select.
  const candidates = generateCandidateRoutes(stops, destinationAvailable ? destination : null);
  const norms = {
    maxDist: Math.max(0.001, ...candidates.map((c) => calculateRouteDistance(c.order, destinationAvailable ? destination : null).totalDistanceKm)),
    maxStops: Math.max(1, ...candidates.map((c) => c.order.length)),
    maxLoad: Math.max(1, ...candidates.map((c) => c.order.reduce((s, x) => s + (Number(x.allocatedQtyKg) || 0), 0)))
  };
  const dest = destinationAvailable ? destination : null;
  const evaluations = candidates.map((c) => evaluateCandidate(c, dest, capacity, norms));
  const best = selectBestRoute(evaluations);

  const vehicles = buildVehicles(best.order, capacity, dest);

  const totalAllocatedKg = plan.allocatedKg;
  const avgUtil = vehicles.length > 0
    ? round1(vehicles.reduce((s, v) => s + v.loadKg, 0) / (vehicles.length * capacity) * 100)
    : 0;

  const bestCollectionKm = calculateRouteDistance(best.order, dest).collectionKm;

  return {
    success: true,
    mode: 'logistics-recommendation',
    status: plan.status,
    crop: plan.crop || null,
    requirement: plan.requirement || null,
    district: plan.district || null,
    requiredQtyKg: plan.requiredQtyKg,
    vehicleCapacityKg: capacity,
    totalAllocatedKg,
    shortfallKg: plan.shortfallKg,
    coveragePct: plan.coveragePct,
    vehicleCount: vehicles.length,
    vehicles,
    summary: {
      pickupStops: best.order.length,
      vehiclesRequired: vehicles.length,
      totalLoadKg: totalAllocatedKg,
      vehicleUtilizationPct: avgUtil
    },
    optimization: {
      method: 'multi-constraint-explainable-optimization-v1',
      selectedStrategy: best.strategy,
      candidateCount: candidates.length,
      objective: 'minimize estimated geographic distance while maintaining feasible capacity and efficient collection',
      weights: { ...OPTIMIZATION_WEIGHTS },
      weightsNote: 'Explainable optimization weights (heuristic, not learned from ML training).',
      destinationAvailable,
      explanation: [
        'Compared multiple deterministic collection sequences.',
        'Minimized estimated geographic distance.',
        'Checked vehicle capacity feasibility.',
        'Considered pickup-stop count and vehicle utilization.',
        destinationAvailable
          ? 'Included the final destination leg in every candidate.'
          : 'No destination coordinates supplied: final delivery leg is not included.',
        'AI-assisted explainable optimizer selected this route.'
      ]
    },
    routeComparison: evaluations
      .sort((a, b) => a.score - b.score)
      .map((e) => ({
        strategy: e.strategy,
        totalDistanceKm: e.totalDistanceKm,
        vehicleCount: e.vehicleCount,
        utilizationPct: e.utilizationPct,
        pickupStops: e.pickupStops,
        score: e.score
      })),
    selectedRoute: {
      strategy: best.strategy,
      score: best.score,
      estimatedDistanceKm: calculateRouteDistance(best.order, dest).totalDistanceKm,
      estimatedCollectionKm: bestCollectionKm
    },
    destinationAvailable,
    method: 'nearest-feasible-stop heuristic + Haversine geographic distance',
    disclaimer: 'Route distance is an estimated geographic distance and not live road-network distance. No live traffic, road restrictions, or time-window optimization. No real fleet dispatch. Optimization weights are explainable heuristic weights, not a learned ML model.'
  };
}

// Optional subset: restrict the plan to caller-selected produce IDs (e.g. the
// lines the buyer ticked on the procurement page). Allocations are re-cut
// greedily in plan-score order so totals stay consistent and never exceed the
// required quantity. District is never substituted (enforced by plan service).
function applyProduceSubset(plan, produceIds) {
  if (!produceIds || produceIds.length === 0) return plan;
  const wanted = new Set(produceIds);
  const kept = plan.lines.filter((l) => wanted.has(l.produceId));
  let remaining = plan.requiredQtyKg;
  const lines = [];
  for (const l of kept) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, l.availableQtyKg);
    remaining -= take;
    lines.push({ ...l, allocatedQtyKg: take });
  }
  const allocatedKg = lines.reduce((s, l) => s + l.allocatedQtyKg, 0);
  const shortfallKg = Math.max(0, plan.requiredQtyKg - allocatedKg);
  const coveragePct = plan.requiredQtyKg > 0 ? round1((allocatedKg / plan.requiredQtyKg) * 100) : 0;
  const fpoMap = {};
  for (const l of lines) {
    const key = l.fpoName || 'Independent';
    if (!fpoMap[key]) fpoMap[key] = { fpoName: key, allocatedKg: 0, lots: 0 };
    fpoMap[key].allocatedKg += l.allocatedQtyKg;
    fpoMap[key].lots += 1;
  }
  return {
    ...plan,
    lines,
    allocatedKg,
    shortfallKg,
    coveragePct,
    status: allocatedKg <= 0 ? 'NO_SUPPLY' : shortfallKg <= 0 ? 'FULFILLED' : 'PARTIALLY_FULFILLED',
    fpoRollup: Object.values(fpoMap).sort((a, b) => b.allocatedKg - a.allocatedKg)
  };
}

async function logisticsForForecast({ cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg, produceIds, deliveryLat, deliveryLng, deliveryName, vehicleCapacityKg }) {
  const full = await planForForecast({ cropId, district, requiredQtyKg, qualityGrade, maxPricePerKg });
  const plan = applyProduceSubset(full, produceIds);
  const destination = deliveryLat != null && deliveryLng != null
    ? { name: deliveryName || 'Buyer destination', latitude: Number(deliveryLat), longitude: Number(deliveryLng) }
    : null;
  return planLogistics({ mode: 'forecast', plan, destination, vehicleCapacityKg });
}

async function logisticsForRequirement({ requirementId, district, requiredQtyKg, produceIds, vehicleCapacityKg, deliveryLat, deliveryLng, deliveryName }) {
  const full = await planForRequirement(requirementId, { district, requiredQtyKg });
  const plan = applyProduceSubset(full, produceIds);
  // Default destination: the requirement's own delivery coordinates (existing data).
  let destination = null;
  if (deliveryLat != null && deliveryLng != null) {
    destination = { name: deliveryName || 'Buyer destination', latitude: Number(deliveryLat), longitude: Number(deliveryLng) };
  } else {
    const req = await get(
      `SELECT delivery_location, delivery_lat, delivery_lng FROM procurement_requirements WHERE id = ?`,
      [requirementId]
    );
    if (req && req.delivery_lat != null && req.delivery_lng != null) {
      destination = { name: req.delivery_location || 'Buyer destination', latitude: Number(req.delivery_lat), longitude: Number(req.delivery_lng) };
    }
  }
  return planLogistics({ mode: 'requirement', plan, destination, vehicleCapacityKg });
}

module.exports = {
  logisticsForForecast,
  logisticsForRequirement,
  DEFAULT_VEHICLE_CAPACITY_KG,
  haversineKm,
  generateCandidateRoutes,
  calculateRouteDistance,
  scoreRoute,
  evaluateCandidate,
  selectBestRoute
};
