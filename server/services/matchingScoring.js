// Shared 5-factor supplier/buyer matching scorer.
// Extracted verbatim from routes/matching.js so existing matching endpoints and
// the AI Copilot use one implementation without duplicating business logic.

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

module.exports = { calculateDistance, scorePair };
