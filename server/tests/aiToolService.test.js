const test = require('node:test');
const assert = require('node:assert/strict');
const { db, get, query } = require('../db/database');
const { executeTool, getToolDeclarations } = require('../services/aiToolService');

const FORBIDDEN_KEYS = new Set([
  'password_hash',
  'bank_account_placeholder',
  'phone',
  'email',
  'latitude',
  'longitude',
  'pickup_lat',
  'pickup_lng',
  'delivery_lat',
  'delivery_lng',
  'current_lat',
  'current_lng',
  'driver_phone'
]);

function collectForbiddenKeys(value, path = 'root', found = []) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => collectForbiddenKeys(v, `${path}[${i}]`, found));
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) found.push(`${path}.${key}`);
      collectForbiddenKeys(val, `${path}.${key}`, found);
    }
  }
  return found;
}

function assertNoPrivateFields(value, label) {
  const found = collectForbiddenKeys(value);
  assert.deepEqual(found, [], `${label} leaked private fields: ${found.join(', ')}`);
}

test.after(() => new Promise((resolve) => db.close(() => resolve())));

test('role tool declarations are scoped to the requested role', () => {
  const farmerTools = getToolDeclarations('farmer').map((t) => t.name);
  const buyerTools = getToolDeclarations('buyer').map((t) => t.name);
  const adminTools = getToolDeclarations('admin').map((t) => t.name);

  assert.ok(farmerTools.includes('get_my_produce'));
  assert.ok(farmerTools.includes('list_open_requirements'));
  assert.ok(!farmerTools.includes('get_my_requirements'));
  assert.ok(!farmerTools.includes('get_platform_overview'));

  assert.ok(buyerTools.includes('list_available_produce'));
  assert.ok(buyerTools.includes('get_requirement_matches'));
  assert.ok(!buyerTools.includes('get_my_produce'));
  assert.ok(!buyerTools.includes('get_platform_overview'));

  assert.ok(adminTools.includes('get_platform_overview'));
  assert.ok(!adminTools.includes('get_my_produce'));
  assert.ok(!adminTools.includes('list_available_produce'));

  assert.deepEqual(getToolDeclarations('guest'), []);
});

test('farmer tools retrieve real marketplace data without private fields', async () => {
  const crops = await executeTool({ role: 'farmer', userId: 'usr_f1', name: 'list_crops', args: {} });
  assert.ok(crops.output.count >= 8);
  assert.ok(crops.output.crops.some((c) => c.id === 'crop_tomato' && c.name === 'Tomato'));
  assertNoPrivateFields(crops.output, 'list_crops');

  const profile = await executeTool({ role: 'farmer', userId: 'usr_f1', name: 'get_my_farmer_profile', args: {} });
  assert.equal(profile.output.profile.id, 'frm_1');
  assertNoPrivateFields(profile.output, 'get_my_farmer_profile');

  const produce = await executeTool({ role: 'farmer', userId: 'usr_f1', name: 'get_my_produce', args: {} });
  const ownListing = await get(`SELECT id, title FROM produce_listings WHERE id = 'prod_1'`);
  assert.ok(produce.output.listings.some((l) => l.id === ownListing.id && l.title === ownListing.title));
  assertNoPrivateFields(produce.output, 'get_my_produce');

  const requirements = await executeTool({
    role: 'farmer',
    userId: 'usr_f1',
    name: 'list_open_requirements',
    args: { cropNameOrId: 'Tomato' }
  });
  assert.ok(requirements.output.count >= 1);
  assert.ok(requirements.output.requirements.every((r) => r.crop_name === 'Tomato'));
  assertNoPrivateFields(requirements.output, 'list_open_requirements');

  const insight = await executeTool({
    role: 'farmer',
    userId: 'usr_f1',
    name: 'get_market_insight',
    args: { cropNameOrId: 'Tomato', district: 'Eluru' }
  });
  assert.equal(insight.output.crop.id, 'crop_tomato');
  assert.ok(insight.output.forecast);
  assert.ok(typeof insight.output.disclaimer === 'string' && insight.output.disclaimer.length > 0);
  assertNoPrivateFields(insight.output, 'get_market_insight');
});

test('farmer can match only their own produce listing', async () => {
  const own = await executeTool({
    role: 'farmer',
    userId: 'usr_f1',
    name: 'get_farmer_produce_matches',
    args: { produceId: 'prod_1' }
  });
  assert.ok(Array.isArray(own.output.matches));
  assert.ok(own.output.scoringNote.includes('rule-based'));
  assertNoPrivateFields(own.output, 'get_farmer_produce_matches');

  const otherListing = await get(`SELECT id FROM produce_listings WHERE farmer_id != 'frm_1' LIMIT 1`);
  const denied = await executeTool({
    role: 'farmer',
    userId: 'usr_f1',
    name: 'get_farmer_produce_matches',
    args: { produceId: otherListing.id }
  });
  assert.match(denied.error, /not owned|not found/i);
});

test('buyer tools retrieve real suppliers and only own requirement matches', async () => {
  const produce = await executeTool({
    role: 'buyer',
    userId: 'usr_b1',
    name: 'list_available_produce',
    args: { cropNameOrId: 'Tomato' }
  });
  assert.ok(produce.output.count >= 1);
  assert.ok(produce.output.produce.every((p) => p.crop_name === 'Tomato'));
  assert.ok(produce.output.dataNote.includes('withheld'));
  assertNoPrivateFields(produce.output, 'list_available_produce');

  const ownRequirement = await get(`SELECT id FROM procurement_requirements WHERE buyer_id = 'org_1' LIMIT 1`);
  const matches = await executeTool({
    role: 'buyer',
    userId: 'usr_b1',
    name: 'get_requirement_matches',
    args: { requirementId: ownRequirement.id }
  });
  assert.equal(matches.output.requirement.id, ownRequirement.id);
  if (matches.output.matches.length > 1) {
    for (let i = 1; i < matches.output.matches.length; i += 1) {
      assert.ok(matches.output.matches[i - 1].finalMatchScore >= matches.output.matches[i].finalMatchScore);
    }
  }
  assert.ok(matches.output.scoringNote.includes('not an AI prediction'));
  assertNoPrivateFields(matches.output, 'get_requirement_matches');

  const foreignRequirement = await get(`SELECT id FROM procurement_requirements WHERE buyer_id != 'org_1' LIMIT 1`);
  const denied = await executeTool({
    role: 'buyer',
    userId: 'usr_b1',
    name: 'get_requirement_matches',
    args: { requirementId: foreignRequirement.id }
  });
  assert.match(denied.error, /not accessible/i);
});

test('cross-role and unapproved tool calls are rejected', async () => {
  const farmerCallingBuyerTool = await executeTool({
    role: 'farmer',
    userId: 'usr_f1',
    name: 'list_available_produce',
    args: {}
  });
  assert.match(farmerCallingBuyerTool.error, /not available for this role/i);

  const buyerCallingAdminTool = await executeTool({
    role: 'buyer',
    userId: 'usr_b1',
    name: 'get_platform_overview',
    args: {}
  });
  assert.match(buyerCallingAdminTool.error, /not available for this role/i);

  const unknownRole = await executeTool({
    role: 'transporter',
    userId: 'usr_f1',
    name: 'list_crops',
    args: {}
  });
  assert.match(unknownRole.error, /not available for this role/i);
});

test('admin tool returns aggregate counts with no private records', async () => {
  const overview = await executeTool({ role: 'admin', userId: 'usr_a1', name: 'get_platform_overview', args: {} });
  assert.ok(Array.isArray(overview.output.usersByRole));
  assert.ok(overview.output.usersByRole.every((r) => r.role && typeof r.count === 'number' && Object.keys(r).length === 2));
  assert.equal(typeof overview.output.crops, 'number');
  assertNoPrivateFields(overview.output, 'get_platform_overview');
});

test('orders and requests are scoped to the authenticated account', async () => {
  const farmerOrders = await executeTool({ role: 'farmer', userId: 'usr_f1', name: 'get_my_orders', args: {} });
  const frmOrders = await query(`SELECT id FROM orders WHERE farmer_id = 'frm_1'`);
  const allowedIds = new Set(frmOrders.map((o) => o.id));
  assert.ok(farmerOrders.output.orders.every((o) => allowedIds.has(o.id)));
  assertNoPrivateFields(farmerOrders.output, 'farmer get_my_orders');

  const buyerOrders = await executeTool({ role: 'buyer', userId: 'usr_b1', name: 'get_my_orders', args: {} });
  const orgOrders = await query(`SELECT id FROM orders WHERE buyer_id = 'org_1'`);
  const buyerAllowedIds = new Set(orgOrders.map((o) => o.id));
  assert.ok(buyerOrders.output.orders.every((o) => buyerAllowedIds.has(o.id)));
  assertNoPrivateFields(buyerOrders.output, 'buyer get_my_orders');
});
