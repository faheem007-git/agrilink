// Shared supplier-matching retrieval service.
// Used by the existing /api/matching routes and by read-only AI Copilot tools.
const { query, get } = require('../db/database');
const { scorePair } = require('./matchingScoring');

/**
 * Buyer requirement -> ranked available produce listings.
 * Returns null when the requirement does not exist.
 */
async function getRequirementMatches(reqId) {
  const requirement = await get(`
    SELECT pr.*, c.name as crop_name, o.company_name as buyer_company, o.trust_score as buyer_trust
    FROM procurement_requirements pr
    JOIN crops c ON pr.crop_id = c.id
    JOIN organizations o ON pr.buyer_id = o.id
    WHERE pr.id = ?
  `, [reqId]);

  if (!requirement) return null;

  // Find candidate produce listings for this crop
  // (No farmer contact details: public matches carry identity/coarse
  // location only; contact happens through authenticated requests.)
  const candidates = await query(`
    SELECT pl.*, c.name as crop_name,
           f.name as farmer_name, f.village as farmer_village,
           f.district as farmer_district, f.reliability_score, f.rating as farmer_rating,
           f.total_orders, f.verified_status as farmer_verified
    FROM produce_listings pl
    JOIN crops c ON pl.crop_id = c.id
    JOIN farmers f ON pl.farmer_id = f.id
    WHERE pl.crop_id = ? AND pl.status = 'Available'
  `, [requirement.crop_id]);

  const scoredMatches = candidates.map(candidate => {
    const scoring = scorePair(candidate, requirement);
    return {
      produceId: candidate.id,
      farmerId: candidate.farmer_id,
      farmerName: candidate.farmer_name,
      farmerVillage: candidate.farmer_village,
      farmerDistrict: candidate.farmer_district,
      farmerRating: candidate.farmer_rating,
      farmerReliability: candidate.reliability_score,
      farmerTotalOrders: candidate.total_orders,
      farmerVerified: candidate.farmer_verified === 'VERIFIED',
      cropName: candidate.crop_name,
      cropId: candidate.crop_id,
      title: candidate.title,
      imageUrl: candidate.image_url,
      availableQtyKg: candidate.available_qty_kg,
      totalQtyKg: candidate.total_qty_kg,
      qualityGrade: candidate.quality_grade,
      pricePerKg: candidate.expected_price_per_kg,
      distanceKm: scoring.distanceKm,
      finalMatchScore: scoring.finalMatchScore,
      scoreBreakdown: scoring.scoreBreakdown
    };
  });

  scoredMatches.sort((a, b) => b.finalMatchScore - a.finalMatchScore);

  return {
    requirement,
    totalMatches: scoredMatches.length,
    matches: scoredMatches
  };
}

/**
 * Produce listing -> ranked open buyer requirements.
 * Returns null when the produce listing does not exist.
 */
async function getProduceMatches(produceId) {
  const produce = await get(`
    SELECT pl.*, c.name as crop_name,
           f.name as farmer_name, f.village as farmer_village,
           f.district as farmer_district, f.reliability_score, f.rating as farmer_rating,
           f.total_orders, f.verified_status as farmer_verified
    FROM produce_listings pl
    JOIN crops c ON pl.crop_id = c.id
    JOIN farmers f ON pl.farmer_id = f.id
    WHERE pl.id = ?
  `, [produceId]);

  if (!produce) return null;

  // Find all open buyer requirements for this crop
  // (No buyer contact details in public matches.)
  const requirements = await query(`
    SELECT pr.*, c.name as crop_name,
           o.company_name, o.business_type, pr.delivery_location as buyer_district,
           o.trust_score, o.verified_status as buyer_verified
    FROM procurement_requirements pr
    JOIN crops c ON pr.crop_id = c.id
    JOIN organizations o ON pr.buyer_id = o.id
    WHERE pr.crop_id = ? AND pr.status IN ('Open', 'Matching')
  `, [produce.crop_id]);

  const scoredMatches = requirements.map(reqItem => {
    const scoring = scorePair(produce, reqItem);
    return {
      requirementId: reqItem.id,
      buyerId: reqItem.buyer_id,
      buyerCompany: reqItem.company_name,
      buyerBusinessType: reqItem.business_type,
      buyerDistrict: reqItem.buyer_district || reqItem.delivery_location || 'Eluru',
      buyerState: 'Andhra Pradesh',
      buyerTrustScore: reqItem.trust_score,
      buyerVerified: reqItem.buyer_verified === 'VERIFIED',
      cropId: reqItem.crop_id,
      cropName: reqItem.crop_name,
      title: reqItem.title,
      quantityKg: reqItem.quantity_kg,
      qualityGrade: reqItem.quality_grade,
      maxPricePerKg: reqItem.max_price_per_kg,
      requiredDeliveryDate: reqItem.required_delivery_date,
      deliveryLocation: reqItem.delivery_location,
      specialRequirements: reqItem.special_requirements,
      distanceKm: scoring.distanceKm,
      finalMatchScore: scoring.finalMatchScore,
      scoreBreakdown: scoring.scoreBreakdown
    };
  });

  scoredMatches.sort((a, b) => b.finalMatchScore - a.finalMatchScore);

  return {
    produce,
    totalMatches: scoredMatches.length,
    matches: scoredMatches
  };
}

module.exports = { getRequirementMatches, getProduceMatches };
