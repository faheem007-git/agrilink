const express = require('express');
const router = express.Router();
const { query, get, run } = require('../db/database');
const { getRequirementMatches, getProduceMatches } = require('../services/matchingService');

// 1. GET /api/matching/requirement/:reqId (Buyer finds matching farmer produce listings)
router.get('/requirement/:reqId', async (req, res) => {
  try {
    const result = await getRequirementMatches(req.params.reqId);
    if (!result) return res.status(404).json({ error: 'Requirement not found' });

    res.json({
      success: true,
      requirement: result.requirement,
      totalMatches: result.totalMatches,
      matches: result.matches
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. GET /api/matching/produce/:produceId (Farmer finds matching commercial buyer demands)
router.get('/produce/:produceId', async (req, res) => {
  try {
    const result = await getProduceMatches(req.params.produceId);
    if (!result) return res.status(404).json({ error: 'Produce listing not found' });

    res.json({
      success: true,
      produce: result.produce,
      totalMatches: result.totalMatches,
      matches: result.matches
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. GET /api/matching/farmer/:farmerId (All buyer matches across all farmer produce)
router.get('/farmer/:farmerId', async (req, res) => {
  try {
    const produceList = await query(`
      SELECT pl.*, c.name as crop_name,
             f.name as farmer_name, f.village as farmer_village,
             f.district as farmer_district, f.reliability_score, f.rating as farmer_rating,
             f.total_orders, f.verified_status as farmer_verified
      FROM produce_listings pl
      JOIN crops c ON pl.crop_id = c.id
      JOIN farmers f ON pl.farmer_id = f.id
      WHERE pl.farmer_id = ? AND pl.status = 'Available'
    `, [req.params.farmerId]);

    const results = [];

    for (const produce of produceList) {
      const requirements = await query(`
        SELECT pr.*, c.name as crop_name,
               o.company_name, o.business_type, pr.delivery_location as buyer_district,
               o.trust_score, o.verified_status as buyer_verified
        FROM procurement_requirements pr
        JOIN crops c ON pr.crop_id = c.id
        JOIN organizations o ON pr.buyer_id = o.id
        WHERE pr.crop_id = ? AND pr.status IN ('Open', 'Matching')
      `, [produce.crop_id]);

      const matchedBuyers = requirements.map(reqItem => {
        const scoring = scorePair(produce, reqItem);
        return {
          requirementId: reqItem.id,
          buyerId: reqItem.buyer_id,
          buyerCompany: reqItem.company_name,
          buyerBusinessType: reqItem.business_type,
          buyerDistrict: reqItem.buyer_district,
          buyerTrustScore: reqItem.trust_score,
          buyerVerified: reqItem.buyer_verified === 'VERIFIED',
          title: reqItem.title,
          quantityKg: reqItem.quantity_kg,
          qualityGrade: reqItem.quality_grade,
          maxPricePerKg: reqItem.max_price_per_kg,
          requiredDeliveryDate: reqItem.required_delivery_date,
          deliveryLocation: reqItem.delivery_location,
          distanceKm: scoring.distanceKm,
          finalMatchScore: scoring.finalMatchScore,
          scoreBreakdown: scoring.scoreBreakdown
        };
      }).sort((a, b) => b.finalMatchScore - a.finalMatchScore);

      results.push({
        produceId: produce.id,
        cropName: produce.crop_name,
        cropId: produce.crop_id,
        title: produce.title,
        availableQtyKg: produce.available_qty_kg,
        qualityGrade: produce.quality_grade,
        pricePerKg: produce.expected_price_per_kg,
        district: produce.district,
        imageUrl: produce.image_url,
        matchCount: matchedBuyers.length,
        topMatchScore: matchedBuyers.length > 0 ? matchedBuyers[0].finalMatchScore : 0,
        matches: matchedBuyers
      });
    }

    res.json({
      success: true,
      farmerId: req.params.farmerId,
      totalProduce: results.length,
      produceMatches: results
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. GET /api/matching/browse (Marketplace-wide match explorer for both roles)
router.get('/browse', async (req, res) => {
  try {
    const { cropId, district, minScore, role } = req.query;

    let produceSql = `
      SELECT pl.*, c.name as crop_name,
             f.name as farmer_name, f.village as farmer_village,
             f.district as farmer_district, f.reliability_score, f.rating as farmer_rating,
             f.total_orders, f.verified_status as farmer_verified
      FROM produce_listings pl
      JOIN crops c ON pl.crop_id = c.id
      JOIN farmers f ON pl.farmer_id = f.id
      WHERE pl.status = 'Available'
    `;
    const pParams = [];
    if (cropId) {
      produceSql += ` AND pl.crop_id = ?`;
      pParams.push(cropId);
    }
    if (district) {
      produceSql += ` AND pl.district LIKE ?`;
      pParams.push(`%${district}%`);
    }

    const produceCandidates = await query(produceSql, pParams);

    let reqSql = `
      SELECT pr.*, c.name as crop_name,
             o.company_name, o.business_type, pr.delivery_location as buyer_district,
             o.trust_score, o.verified_status as buyer_verified
      FROM procurement_requirements pr
      JOIN crops c ON pr.crop_id = c.id
      JOIN organizations o ON pr.buyer_id = o.id
      WHERE pr.status IN ('Open', 'Matching')
    `;
    const rParams = [];
    if (cropId) {
      reqSql += ` AND pr.crop_id = ?`;
      rParams.push(cropId);
    }
    const reqCandidates = await query(reqSql, rParams);

    const matches = [];
    const minThreshold = minScore ? parseInt(minScore, 10) : 50;

    for (const p of produceCandidates) {
      const matchingReqs = reqCandidates.filter(r => r.crop_id === p.crop_id);
      for (const r of matchingReqs) {
        const scoring = scorePair(p, r);
        if (scoring.finalMatchScore >= minThreshold) {
          matches.push({
            id: `match_${p.id}_${r.id}`,
            cropId: p.crop_id,
            cropName: p.crop_name,
            finalMatchScore: scoring.finalMatchScore,
            distanceKm: scoring.distanceKm,
            scoreBreakdown: scoring.scoreBreakdown,
            produce: {
              id: p.id,
              farmerId: p.farmer_id,
              farmerName: p.farmer_name,
              farmerDistrict: p.district,
              availableQtyKg: p.available_qty_kg,
              qualityGrade: p.quality_grade,
              pricePerKg: p.expected_price_per_kg,
              imageUrl: p.image_url,
              rating: p.farmer_rating,
              verified: p.farmer_verified === 'VERIFIED'
            },
            requirement: {
              id: r.id,
              buyerId: r.buyer_id,
              buyerCompany: r.company_name,
              buyerDistrict: r.buyer_district,
              quantityKg: r.quantity_kg,
              qualityGrade: r.quality_grade,
              maxPricePerKg: r.max_price_per_kg,
              requiredDeliveryDate: r.required_delivery_date,
              trustScore: r.trust_score,
              verified: r.buyer_verified === 'VERIFIED'
            }
          });
        }
      }
    }

    matches.sort((a, b) => b.finalMatchScore - a.finalMatchScore);

    res.json({
      success: true,
      totalMatches: matches.length,
      matches
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. POST /api/matching/farmer-proposal (Farmer directly sends offer to a matched buyer requirement)
router.post('/farmer-proposal', async (req, res) => {
  try {
    const produce_id = req.body.produce_id || req.body.produceId;
    const requirement_id = req.body.requirement_id || req.body.requirementId;
    const offered_price_per_kg = req.body.offered_price_per_kg || req.body.offeredPrice || req.body.offered_price;
    const offered_qty_kg = req.body.offered_qty_kg || req.body.offeredQty || req.body.offered_qty;
    const delivery_date = req.body.delivery_date || req.body.deliveryDate;
    const note = req.body.note || req.body.notes;

    if (!produce_id || !requirement_id || !offered_price_per_kg || !offered_qty_kg) {
      return res.status(400).json({ error: 'Missing required proposal parameters.' });
    }

    const produce = await get(`SELECT * FROM produce_listings WHERE id = ?`, [produce_id]);
    if (!produce) return res.status(404).json({ error: 'Produce listing not found' });

    const requirement = await get(`SELECT * FROM procurement_requirements WHERE id = ?`, [requirement_id]);
    if (!requirement) return res.status(404).json({ error: 'Requirement not found' });

    const farmer = await get(`SELECT * FROM farmers WHERE id = ?`, [produce.farmer_id]);
    const buyer = await get(`SELECT * FROM organizations WHERE id = ?`, [requirement.buyer_id]);

    const requestId = `pr_${Date.now()}`;
    const now = new Date().toISOString();

    await run(`
      INSERT INTO purchase_requests (
        id, requirement_id, produce_id, buyer_id, farmer_id, requested_qty_kg,
        offered_price_per_kg, counter_price_per_kg, delivery_date, status, last_actor, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'farmer', ?, ?, ?)
    `, [
      requestId, requirement.id, produce.id, requirement.buyer_id, produce.farmer_id,
      parseFloat(offered_qty_kg), parseFloat(offered_price_per_kg), parseFloat(offered_price_per_kg),
      delivery_date || requirement.required_delivery_date, note || `Direct commercial proposal from verified farmer ${farmer ? farmer.name : ''}`,
      now, now
    ]);

    // Negotiation history entry
    await run(`
      INSERT INTO negotiation_history (id, request_id, sender_role, sender_name, price_per_kg, qty_kg, delivery_date, note, created_at)
      VALUES (?, ?, 'farmer', ?, ?, ?, ?, ?, ?)
    `, [
      `nh_${Date.now()}`, requestId, farmer ? farmer.name : 'Farmer',
      parseFloat(offered_price_per_kg), parseFloat(offered_qty_kg), delivery_date || requirement.required_delivery_date,
      note || `Farmer initiated proposal: ₹${offered_price_per_kg}/kg for ${parseFloat(offered_qty_kg).toLocaleString()} kg`,
      now
    ]);

    // Send notification to buyer
    const buyerUser = await get(`SELECT u.id FROM organizations o JOIN users u ON o.user_id = u.id WHERE o.id = ?`, [requirement.buyer_id]);
    if (buyerUser) {
      await run(`
        INSERT INTO notifications (id, user_id, title, message, type, link)
        VALUES (?, ?, 'New Proposal from Matched Farmer!', ?, 'request', '/buyer/negotiations')
      `, [
        `notif_${Date.now()}`, buyerUser.id,
        `Farmer ${farmer ? farmer.name : 'A farmer'} submitted a direct offer for ${requirement.title}: ${offered_qty_kg} kg at ₹${offered_price_per_kg}/kg.`
      ]);
    }

    const created = await get(`SELECT * FROM purchase_requests WHERE id = ?`, [requestId]);
    res.status(201).json({ success: true, message: 'Proposal dispatched successfully to buyer!', request: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
