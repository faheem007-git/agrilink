// Read-only, role-scoped tool layer for the AgriLink AI Copilot.
//
// Security model:
//  - Caller identity (userId + role) always comes from the verified JWT, never
//    from model-supplied tool arguments.
//  - Every handler returns a whitelisted, JSON-serialisable subset of data.
//  - No handler mutates the database or calls a write route.
//  - Contact details, credentials and precise coordinates of other users are
//    never returned.
const { query, get } = require('../db/database');
const { computeDemandForecast } = require('./forecastService');
const { getRequirementMatches, getProduceMatches } = require('./matchingService');

const CROP_ALIASES = {
  paddy: 'crop_rice',
  rice: 'crop_rice',
  'paddy rice': 'crop_rice',
  corn: 'crop_maize',
  maize: 'crop_maize',
  'maize (corn)': 'crop_maize',
  chili: 'crop_chilli',
  chilli: 'crop_chilli',
  chillies: 'crop_chilli',
  'red chilli': 'crop_chilli',
  'red chili': 'crop_chilli',
  turmeric: 'crop_turmeric',
  cotton: 'crop_cotton',
  banana: 'crop_banana',
  mango: 'crop_mango',
  tomato: 'crop_tomato',
  tomatoes: 'crop_tomato'
};

function text(value, max = 120) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function listCropNames() {
  const rows = await query(`SELECT name FROM crops ORDER BY name ASC`);
  return rows.map((r) => r.name);
}

async function resolveCrop(input) {
  const raw = text(input, 80);
  if (!raw) return { crop: null, available: await listCropNames() };
  const lower = raw.toLowerCase();
  const crops = await query(`SELECT * FROM crops ORDER BY name ASC`);

  let crop = crops.find(
    (c) => String(c.id).toLowerCase() === lower || String(c.name).toLowerCase() === lower
  );
  if (!crop && CROP_ALIASES[lower]) {
    crop = crops.find((c) => c.id === CROP_ALIASES[lower]);
  }
  if (!crop) {
    crop = crops.find((c) => {
      const n = String(c.name).toLowerCase();
      return n.includes(lower) || lower.includes(n);
    });
  }
  return { crop: crop || null, available: crops.map((c) => c.name) };
}

async function getFarmerForUser(userId) {
  return get(
    `SELECT id, name, village, district, state, farm_size_acres, experience_years,
            fpo_name, reliability_score, rating, total_orders, verified_status
     FROM farmers WHERE user_id = ?`,
    [userId]
  );
}

async function getOrganizationForUser(userId) {
  return get(
    `SELECT id, company_name, business_type, reg_number, address, contact_person,
            procurement_team_size, trust_score, verified_status
     FROM organizations WHERE user_id = ?`,
    [userId]
  );
}

// ── Tool handlers ──────────────────────────────────────────────────────────

async function listCrops() {
  const crops = await query(`
    SELECT id, name, category, variety, season, current_market_price,
           min_price, max_price, price_trend, indicative_forecast_min, indicative_forecast_max
    FROM crops ORDER BY name ASC
  `);
  return {
    count: crops.length,
    unit: 'INR per kg',
    crops,
    dataNote:
      'Reference prices from the AgriLink crop catalogue. They are not live mandi quotes and may be dated.'
  };
}

async function getMarketInsight({ args }) {
  const { crop, available } = await resolveCrop(args.cropNameOrId);
  if (!crop) {
    return {
      error: `Unknown crop "${text(args.cropNameOrId, 80) || '(missing)'}". Known crops: ${available.join(', ')}.`
    };
  }
  const district = text(args.district, 80);
  if (!district) {
    return { error: 'A district is required for market insights (for example, Eluru or Guntur).' };
  }
  const requestedHorizon = Number(args.horizonDays);
  const horizonDays = [7, 14, 30].includes(requestedHorizon) ? requestedHorizon : undefined;

  let insight;
  try {
    insight = await computeDemandForecast(crop.id, district, horizonDays);
  } catch (err) {
    return { error: err.message || 'Unable to compute market insight for that crop and district.' };
  }

  const observed = await query(`
    SELECT district, market_name, price_date, modal_price, min_price, max_price, arrival_tonnes
    FROM market_prices
    WHERE crop_id = ? AND district LIKE ?
    ORDER BY price_date DESC LIMIT 10
  `, [crop.id, `%${district}%`]);

  return {
    crop: { id: crop.id, name: crop.name },
    district: insight.district,
    horizonDays: insight.horizonDays,
    forecast: insight.forecast,
    confidence: insight.confidence,
    confidenceReason: insight.confidenceReason,
    priceInsight: insight.priceInsight,
    recommendation: insight.recommendation,
    signals: insight.signals,
    method: insight.method,
    observedMarketPrices: observed,
    disclaimer: insight.disclaimer,
    dataNote:
      'Observed prices are stored AgriLink market records, not live or real-time quotes. Demand forecasts are heuristic estimates from limited platform history. Never present them as guaranteed prices.'
  };
}

async function getMyFarmerProfile({ userId }) {
  const farmer = await getFarmerForUser(userId);
  if (!farmer) return { error: 'No farmer profile is linked to this account.' };
  const verifications = await query(`
    SELECT step_number, step_name, status, notes, verified_at
    FROM farmer_verifications WHERE farmer_id = ? ORDER BY step_number ASC
  `, [farmer.id]);
  return { profile: farmer, verifications };
}

async function getMyProduce({ userId }) {
  const farmer = await getFarmerForUser(userId);
  if (!farmer) return { error: 'No farmer profile is linked to this account.' };
  const listings = await query(`
    SELECT pl.id, pl.title, c.name AS crop_name, pl.total_qty_kg, pl.available_qty_kg,
           pl.quality_grade, pl.expected_price_per_kg, pl.district, pl.state,
           pl.status, pl.verification_status, pl.harvest_date, pl.available_from,
           pl.available_until, pl.created_at,
           (SELECT COUNT(*) FROM procurement_requirements pr
             WHERE pr.crop_id = pl.crop_id AND pr.status IN ('Open', 'Matching')) AS open_buyer_requirements
    FROM produce_listings pl
    JOIN crops c ON pl.crop_id = c.id
    WHERE pl.farmer_id = ?
    ORDER BY pl.created_at DESC LIMIT 20
  `, [farmer.id]);
  return {
    count: listings.length,
    listings,
    dataNote: 'Expected price is the farmer asking price on the listing, not a guaranteed market price.'
  };
}

async function getOpenRequirements({ args }) {
  let cropId = null;
  if (text(args.cropNameOrId, 80)) {
    const { crop, available } = await resolveCrop(args.cropNameOrId);
    if (!crop) {
      return {
        error: `Unknown crop "${text(args.cropNameOrId, 80)}". Known crops: ${available.join(', ')}.`
      };
    }
    cropId = crop.id;
  }

  let sql = `
    SELECT pr.id, pr.title, c.name AS crop_name, pr.quantity_kg, pr.quality_grade,
           pr.min_price_per_kg, pr.max_price_per_kg, pr.preferred_location,
           pr.max_distance_km, pr.required_delivery_date, pr.delivery_location,
           pr.special_requirements, pr.status, pr.created_at,
           o.company_name, o.business_type, o.trust_score, o.verified_status AS buyer_verified
    FROM procurement_requirements pr
    JOIN crops c ON pr.crop_id = c.id
    JOIN organizations o ON pr.buyer_id = o.id
    WHERE pr.status IN ('Open', 'Matching')
  `;
  const params = [];
  if (cropId) {
    sql += ` AND pr.crop_id = ?`;
    params.push(cropId);
  }
  const district = text(args.district, 80);
  if (district) {
    sql += ` AND (pr.preferred_location LIKE ? OR pr.delivery_location LIKE ?)`;
    params.push(`%${district}%`, `%${district}%`);
  }
  sql += ` ORDER BY pr.created_at DESC LIMIT 20`;

  const requirements = await query(sql, params);
  return {
    count: requirements.length,
    requirements,
    dataNote:
      'Open buyer requirements visible in AgriLink. Buyer contact details are intentionally withheld; use the purchase-request workflow to contact a buyer.'
  };
}

async function listAvailableProduce({ args }) {
  let cropId = null;
  if (text(args.cropNameOrId, 80)) {
    const { crop, available } = await resolveCrop(args.cropNameOrId);
    if (!crop) {
      return {
        error: `Unknown crop "${text(args.cropNameOrId, 80)}". Known crops: ${available.join(', ')}.`
      };
    }
    cropId = crop.id;
  }

  let sql = `
    SELECT pl.id, pl.title, c.name AS crop_name, pl.total_qty_kg, pl.available_qty_kg,
           pl.quality_grade, pl.expected_price_per_kg, pl.is_organic, pl.certification,
           pl.district, pl.state, pl.farm_location, pl.available_from,
           pl.available_until, pl.verification_status, pl.status,
           f.name AS farmer_name, f.village AS farmer_village, f.district AS farmer_district,
           f.reliability_score AS farmer_reliability, f.rating AS farmer_rating,
           f.total_orders AS farmer_total_orders, f.verified_status AS farmer_verified
    FROM produce_listings pl
    JOIN crops c ON pl.crop_id = c.id
    JOIN farmers f ON pl.farmer_id = f.id
    WHERE pl.status = 'Available'
  `;
  const params = [];
  if (cropId) {
    sql += ` AND pl.crop_id = ?`;
    params.push(cropId);
  }
  const district = text(args.district, 80);
  if (district) {
    sql += ` AND pl.district LIKE ?`;
    params.push(`%${district}%`);
  }
  const grade = text(args.grade, 40);
  if (grade) {
    sql += ` AND pl.quality_grade = ?`;
    params.push(grade);
  }
  const maxPrice = num(args.maxPricePerKg);
  if (maxPrice !== null) {
    if (maxPrice <= 0) return { error: 'maxPricePerKg must be a positive number.' };
    sql += ` AND pl.expected_price_per_kg <= ?`;
    params.push(maxPrice);
  }
  sql += ` ORDER BY pl.created_at DESC LIMIT 25`;

  const produce = await query(sql, params);
  return {
    count: produce.length,
    produce,
    dataNote:
      'Available farmer listings on AgriLink. Prices are farmer asking prices per kg. Farmer contact details and precise coordinates are withheld; use the normal matching and purchase-request workflow.'
  };
}

async function getMyRequirements({ userId }) {
  const org = await getOrganizationForUser(userId);
  if (!org) return { error: 'No buyer organization is linked to this account.' };
  const requirements = await query(`
    SELECT pr.id, pr.title, c.name AS crop_name, pr.quantity_kg, pr.quality_grade,
           pr.min_price_per_kg, pr.max_price_per_kg, pr.preferred_location,
           pr.max_distance_km, pr.required_delivery_date, pr.delivery_location,
           pr.special_requirements, pr.status, pr.created_at
    FROM procurement_requirements pr
    JOIN crops c ON pr.crop_id = c.id
    WHERE pr.buyer_id = ?
    ORDER BY pr.created_at DESC LIMIT 20
  `, [org.id]);
  return { count: requirements.length, requirements };
}

async function getMyBuyerProfile({ userId }) {
  const org = await getOrganizationForUser(userId);
  if (!org) return { error: 'No buyer organization is linked to this account.' };
  const openRequirements = await get(
    `SELECT COUNT(*) AS count FROM procurement_requirements WHERE buyer_id = ? AND status IN ('Open', 'Matching')`,
    [org.id]
  );
  const activeOrders = await get(
    `SELECT COUNT(*) AS count FROM orders WHERE buyer_id = ? AND status NOT IN ('Completed', 'Cancelled', 'Returned')`,
    [org.id]
  );
  return {
    organization: org,
    counts: {
      openRequirements: openRequirements ? openRequirements.count : 0,
      activeOrders: activeOrders ? activeOrders.count : 0
    }
  };
}

async function getRequirementMatchesTool({ role, userId, args }) {
  const requirementId = text(args.requirementId, 64);
  if (!requirementId) return { error: 'requirementId is required.' };

  const requirement = await get(
    `SELECT id, buyer_id, title, crop_id FROM procurement_requirements WHERE id = ?`,
    [requirementId]
  );
  if (!requirement) return { error: 'Requirement not found or not accessible.' };

  if (role === 'buyer') {
    const org = await getOrganizationForUser(userId);
    if (!org || requirement.buyer_id !== org.id) {
      return { error: 'Requirement not found or not accessible for this buyer account.' };
    }
  } else if (role !== 'admin') {
    return { error: 'This tool is only available to buyers.' };
  }

  try {
    const result = await getRequirementMatches(requirementId);
    if (!result) return { error: 'Requirement not found.' };
    return {
      requirement: {
        id: result.requirement.id,
        title: result.requirement.title,
        cropName: result.requirement.crop_name,
        quantityKg: result.requirement.quantity_kg,
        qualityGrade: result.requirement.quality_grade,
        maxPricePerKg: result.requirement.max_price_per_kg,
        deliveryLocation: result.requirement.delivery_location,
        requiredDeliveryDate: result.requirement.required_delivery_date,
        maxDistanceKm: result.requirement.max_distance_km,
        status: result.requirement.status
      },
      totalMatches: result.totalMatches,
      matches: result.matches.slice(0, 5).map((m) => ({
        produceId: m.produceId,
        farmerName: m.farmerName,
        farmerVillage: m.farmerVillage,
        farmerDistrict: m.farmerDistrict,
        farmerRating: m.farmerRating,
        farmerReliability: m.farmerReliability,
        farmerVerified: m.farmerVerified,
        title: m.title,
        availableQtyKg: m.availableQtyKg,
        qualityGrade: m.qualityGrade,
        pricePerKg: m.pricePerKg,
        distanceKm: m.distanceKm,
        finalMatchScore: m.finalMatchScore,
        scoreBreakdown: m.scoreBreakdown
      })),
      scoringNote:
        'finalMatchScore is a rule-based 5-factor compatibility score (quantity 30, quality 25, location 20, delivery 15, price 10, plus up to 2 reliability bonus), not an AI prediction.'
    };
  } catch (err) {
    return { error: err.message || 'Unable to calculate matches.' };
  }
}

async function getFarmerProduceMatchesTool({ userId, args }) {
  const produceId = text(args.produceId, 64);
  if (!produceId) return { error: 'produceId is required.' };
  const farmer = await getFarmerForUser(userId);
  if (!farmer) return { error: 'No farmer profile is linked to this account.' };
  const owned = await get(`SELECT id, farmer_id FROM produce_listings WHERE id = ?`, [produceId]);
  if (!owned || owned.farmer_id !== farmer.id) {
    return { error: 'Produce listing not found or not owned by this farmer account.' };
  }
  try {
    const result = await getProduceMatches(produceId);
    if (!result) return { error: 'Produce listing not found.' };
    return {
      produce: {
        id: result.produce.id,
        title: result.produce.title,
        cropName: result.produce.crop_name,
        availableQtyKg: result.produce.available_qty_kg,
        qualityGrade: result.produce.quality_grade,
        expectedPricePerKg: result.produce.expected_price_per_kg,
        status: result.produce.status
      },
      totalMatches: result.totalMatches,
      matches: result.matches.slice(0, 5).map((m) => ({
        requirementId: m.requirementId,
        buyerCompany: m.buyerCompany,
        buyerBusinessType: m.buyerBusinessType,
        buyerTrustScore: m.buyerTrustScore,
        buyerVerified: m.buyerVerified,
        title: m.title,
        quantityKg: m.quantityKg,
        qualityGrade: m.qualityGrade,
        maxPricePerKg: m.maxPricePerKg,
        requiredDeliveryDate: m.requiredDeliveryDate,
        deliveryLocation: m.deliveryLocation,
        distanceKm: m.distanceKm,
        finalMatchScore: m.finalMatchScore,
        scoreBreakdown: m.scoreBreakdown
      })),
      scoringNote:
        'finalMatchScore is a rule-based 5-factor compatibility score, not an AI prediction. Buyer contact details are withheld.'
    };
  } catch (err) {
    return { error: err.message || 'Unable to calculate buyer matches.' };
  }
}

async function getMyPurchaseRequests({ role, userId }) {
  let sql = `
    SELECT pr.id, pr.status, pr.requested_qty_kg, pr.offered_price_per_kg,
           pr.counter_price_per_kg, pr.delivery_date, pr.note, pr.created_at,
           pr.updated_at, pl.title AS produce_title, c.name AS crop_name,
           o.company_name AS buyer_company, f.name AS farmer_name
    FROM purchase_requests pr
    JOIN produce_listings pl ON pr.produce_id = pl.id
    JOIN crops c ON pl.crop_id = c.id
    JOIN organizations o ON pr.buyer_id = o.id
    JOIN farmers f ON pr.farmer_id = f.id
  `;
  const params = [];
  if (role === 'farmer') {
    const farmer = await getFarmerForUser(userId);
    if (!farmer) return { error: 'No farmer profile is linked to this account.' };
    sql += ` WHERE pr.farmer_id = ?`;
    params.push(farmer.id);
  } else if (role === 'buyer') {
    const org = await getOrganizationForUser(userId);
    if (!org) return { error: 'No buyer organization is linked to this account.' };
    sql += ` WHERE pr.buyer_id = ?`;
    params.push(org.id);
  } else if (role === 'admin') {
    // Admin can view the latest requests across the platform (no contact details).
  } else {
    return { error: 'Not authorized.' };
  }
  sql += ` ORDER BY pr.updated_at DESC LIMIT 15`;
  const requests = await query(sql, params);
  return { count: requests.length, requests };
}

async function getMyOrders({ role, userId }) {
  let sql = `
    SELECT ord.id, ord.order_code, c.name AS crop_name,
           ord.agreed_qty_kg, ord.agreed_price_per_kg, ord.total_value,
           ord.quality_grade, ord.pickup_location, ord.delivery_location,
           ord.expected_delivery, ord.status, ord.created_at,
           o.company_name AS buyer_company, f.name AS farmer_name,
           d.status AS delivery_status, d.distance_remaining_km,
           d.estimated_arrival, d.vehicle_number, d.progress_pct
    FROM orders ord
    JOIN crops c ON ord.crop_id = c.id
    JOIN organizations o ON ord.buyer_id = o.id
    JOIN farmers f ON ord.farmer_id = f.id
    LEFT JOIN deliveries d ON ord.id = d.order_id
  `;
  const params = [];
  if (role === 'farmer') {
    const farmer = await getFarmerForUser(userId);
    if (!farmer) return { error: 'No farmer profile is linked to this account.' };
    sql += ` WHERE ord.farmer_id = ?`;
    params.push(farmer.id);
  } else if (role === 'buyer') {
    const org = await getOrganizationForUser(userId);
    if (!org) return { error: 'No buyer organization is linked to this account.' };
    sql += ` WHERE ord.buyer_id = ?`;
    params.push(org.id);
  } else if (role === 'admin') {
    // Admin sees recent platform orders, still without private contact fields.
  } else {
    return { error: 'Not authorized.' };
  }
  sql += ` ORDER BY ord.created_at DESC LIMIT 15`;
  const orders = await query(sql, params);
  return { count: orders.length, orders };
}

async function getPlatformOverview() {
  const users = await query(`SELECT role, COUNT(*) AS count FROM users GROUP BY role`);
  const crops = await get(`SELECT COUNT(*) AS count FROM crops`);
  const supply = await get(
    `SELECT COUNT(*) AS listings, COALESCE(SUM(available_qty_kg), 0) AS total_available_kg
     FROM produce_listings WHERE status = 'Available'`
  );
  const demand = await get(
    `SELECT COUNT(*) AS requirements, COALESCE(SUM(quantity_kg), 0) AS total_required_kg
     FROM procurement_requirements WHERE status IN ('Open', 'Matching')`
  );
  const orders = await query(`SELECT status, COUNT(*) AS count FROM orders GROUP BY status`);
  return {
    usersByRole: users,
    crops: crops ? crops.count : 0,
    availableSupply: supply,
    openDemand: demand,
    ordersByStatus: orders,
    dataNote: 'Aggregate platform counts from the AgriLink database. No private user records are included.'
  };
}

// ── Tool declarations (exposed to Gemini only for the matching role) ────────

const S = {
  str: (description) => ({ type: 'STRING', description }),
  int: (description, extra = {}) => ({ type: 'INTEGER', description, ...extra }),
  num: (description) => ({ type: 'NUMBER', description })
};

const DECLARATIONS = {
  list_crops: {
    name: 'list_crops',
    description:
      'List crops in the AgriLink catalogue with platform reference prices (INR per kg), season and variety. Call before answering crop, crop-price or crop-availability questions. Reference prices are not live mandi quotes.',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_market_insight: {
    name: 'get_market_insight',
    description:
      'Get AgriLink market insight for a crop and district: demand/supply forecast, historical price insight, stored market observations and confidence. Read-only heuristic data, not live quotes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        cropNameOrId: S.str('Crop name (e.g. Tomato, Paddy Rice, Red Chilli) or crop id.'),
        district: S.str('District to analyse, e.g. Eluru, Guntur, East Godavari.'),
        horizonDays: S.int('Forecast horizon in days.', { format: 'enum', enum: ['7', '14', '30'] })
      },
      required: ['cropNameOrId', 'district']
    }
  },
  get_my_farmer_profile: {
    name: 'get_my_farmer_profile',
    description:
      'Get the authenticated farmer profile, verification status and verification steps. Use for questions about "my profile", "my verification", "my district".',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_my_produce: {
    name: 'get_my_produce',
    description:
      'List the authenticated farmer own produce listings with quantities, asking price, grade, status and verification. Use for questions about "my listings/produce".',
    parameters: { type: 'OBJECT', properties: {} }
  },
  list_open_requirements: {
    name: 'list_open_requirements',
    description:
      'List open buyer requirements (demand) visible to farmers: crop, quantity, grade, budget ceiling, delivery location/date and buyer company. Use to help farmers find suitable buyers. No buyer contact details.',
    parameters: {
      type: 'OBJECT',
      properties: {
        cropNameOrId: S.str('Optional crop name or crop id to filter by.'),
        district: S.str('Optional district text to filter preferred/delivery location.')
      }
    }
  },
  get_farmer_produce_matches: {
    name: 'get_farmer_produce_matches',
    description:
      'For the authenticated farmer own produce listing, calculate ranked matching buyer requirements with score breakdowns. Requires produceId from get_my_produce.',
    parameters: {
      type: 'OBJECT',
      properties: {
        produceId: S.str('Produce listing id owned by the authenticated farmer, e.g. prod_1.')
      },
      required: ['produceId']
    }
  },
  list_available_produce: {
    name: 'list_available_produce',
    description:
      'List available produce listings for buyers with crop, quantity, grade, farmer asking price, district, verification and public farmer details. Use to help buyers find suppliers or check availability.',
    parameters: {
      type: 'OBJECT',
      properties: {
        cropNameOrId: S.str('Optional crop name or crop id to filter by.'),
        district: S.str('Optional district to filter farm location.'),
        grade: S.str('Optional quality grade, e.g. "Grade A" or "Grade B".'),
        maxPricePerKg: S.num('Optional maximum farmer asking price per kg.')
      }
    }
  },
  get_my_requirements: {
    name: 'get_my_requirements',
    description:
      'List the authenticated buyer organization own procurement requirements with quantity, grade, budget, locations, delivery date and status.',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_my_buyer_profile: {
    name: 'get_my_buyer_profile',
    description:
      'Get the authenticated buyer organization profile, trust/verification status and counts of open requirements and active orders.',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_requirement_matches: {
    name: 'get_requirement_matches',
    description:
      'For a requirement owned by the authenticated buyer, get top supplier matches with the rule-based 5-factor score breakdown. Requires requirementId from get_my_requirements. Use to explain why a supplier matched.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requirementId: S.str('Requirement id owned by the authenticated buyer, e.g. req_1.')
      },
      required: ['requirementId']
    }
  },
  get_my_purchase_requests: {
    name: 'get_my_purchase_requests',
    description:
      'List purchase requests / negotiation status visible to the authenticated user (farmer sees incoming requests, buyer sees outgoing requests), including offered/counter prices and status.',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_my_orders: {
    name: 'get_my_orders',
    description:
      'List orders visible to the authenticated user with order status, agreed price/quantity, counterparty name and delivery status/ETA. Farmers see their sales orders; buyers see their purchase orders.',
    parameters: { type: 'OBJECT', properties: {} }
  },
  get_platform_overview: {
    name: 'get_platform_overview',
    description:
      'Admin-only aggregate platform overview: user counts by role, crop count, available supply, open demand and order counts by status. No private records.',
    parameters: { type: 'OBJECT', properties: {} }
  }
};

const ROLE_TOOLS = {
  farmer: [
    'get_my_farmer_profile',
    'get_my_produce',
    'list_crops',
    'get_market_insight',
    'list_open_requirements',
    'get_farmer_produce_matches',
    'get_my_purchase_requests',
    'get_my_orders'
  ],
  buyer: [
    'get_my_buyer_profile',
    'list_crops',
    'list_available_produce',
    'get_my_requirements',
    'get_requirement_matches',
    'get_market_insight',
    'get_my_purchase_requests',
    'get_my_orders'
  ],
  admin: [
    'get_platform_overview',
    'list_crops',
    'get_market_insight',
    'get_my_orders',
    'get_my_purchase_requests'
  ]
};

const HANDLERS = {
  list_crops: listCrops,
  get_market_insight: getMarketInsight,
  get_my_farmer_profile: getMyFarmerProfile,
  get_my_produce: getMyProduce,
  list_open_requirements: getOpenRequirements,
  get_farmer_produce_matches: getFarmerProduceMatchesTool,
  list_available_produce: listAvailableProduce,
  get_my_requirements: getMyRequirements,
  get_my_buyer_profile: getMyBuyerProfile,
  get_requirement_matches: getRequirementMatchesTool,
  get_my_purchase_requests: getMyPurchaseRequests,
  get_my_orders: getMyOrders,
  get_platform_overview: getPlatformOverview
};

function getToolDeclarations(role) {
  const allowed = ROLE_TOOLS[role] || [];
  return allowed.map((name) => DECLARATIONS[name]);
}

async function executeTool({ role, userId, name, args }) {
  const safeRole = ['farmer', 'buyer', 'admin'].includes(role) ? role : null;
  if (!safeRole || !(ROLE_TOOLS[safeRole] || []).includes(name) || !HANDLERS[name]) {
    return { error: 'Tool is not available for this role.' };
  }
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  try {
    const result = await HANDLERS[name]({ role: safeRole, userId, args: safeArgs });
    if (result && typeof result === 'object' && typeof result.error === 'string' && Object.keys(result).length === 1) {
      return { error: result.error };
    }
    return { output: result };
  } catch (err) {
    console.error(`[AI tool] ${name} failed:`, err.message);
    return { error: 'Unable to retrieve that AgriLink data right now.' };
  }
}

module.exports = {
  getToolDeclarations,
  executeTool,
  ROLE_TOOLS
};
