const test = require('node:test');
const assert = require('node:assert/strict');
const { db, get } = require('../db/database');
const {
  createAiService,
  validateChatRequest,
  resolveModelName,
  DEFAULT_MODEL,
  AiValidationError,
  AiServiceError
} = require('../services/aiService');

test.after(() => new Promise((resolve) => db.close(() => resolve())));

function makeService(generateContent) {
  const calls = [];
  const client = {
    models: {
      generateContent: async (request) => {
        calls.push(request);
        return generateContent(request, calls.length - 1);
      }
    }
  };
  const service = createAiService({
    getClient: () => client,
    getModel: () => 'gemini-test-model',
    now: () => new Date('2026-12-30T08:00:00.000Z')
  });
  return { service, calls };
}

function findFunctionResponses(request) {
  return request.contents
    .flatMap((c) => (Array.isArray(c.parts) ? c.parts : []))
    .filter((p) => p && p.functionResponse)
    .map((p) => p.functionResponse);
}

test('validateChatRequest rejects empty, malformed and oversized payloads', () => {
  const cases = [
    [null, /JSON object/],
    [{}, /Message is required/],
    [{ message: '   ' }, /cannot be empty/],
    [{ message: 42 }, /must be text/],
    [{ message: 'a'.repeat(2001) }, /too long/],
    [{ message: 'hello', history: 'nope' }, /array/],
    [{ message: 'hello', history: [{ role: 'system', content: 'x' }] }, /role must be/],
    [{ message: 'hello', history: [{ role: 'user', content: '' }] }, /cannot be empty/],
    [{ message: 'hello', history: Array.from({ length: 13 }, () => ({ role: 'user', content: 'hi' })) }, /too long/],
    [{ message: 'hello', history: Array.from({ length: 4 }, () => ({ role: 'user', content: 'x'.repeat(3500) })) }, /history is too long/i],
    [{ message: 'hello', language: 'fr' }, /Language must be/]
  ];

  for (const [body, pattern] of cases) {
    assert.throws(() => validateChatRequest(body), (err) => {
      assert.ok(err instanceof AiValidationError);
      assert.equal(err.statusCode, 400);
      assert.match(err.message, pattern);
      return true;
    });
  }

  const valid = validateChatRequest({
    message: '  Show my listings  ',
    history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }],
    language: 'te'
  });
  assert.equal(valid.message, 'Show my listings');
  assert.equal(valid.language, 'te');
  assert.equal(valid.history.length, 2);
});

test('Gemini model configuration uses the current default and normalizes overrides', async () => {
  assert.equal(DEFAULT_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(resolveModelName({}), DEFAULT_MODEL);
  assert.equal(resolveModelName({ GEMINI_MODEL: '   ' }), DEFAULT_MODEL);
  assert.equal(resolveModelName({ GEMINI_MODEL: '  models/gemini-2.5-pro  ' }), 'gemini-2.5-pro');
  assert.equal(resolveModelName({ GEMINI_MODEL: 'gemini-3.5-flash-lite:generateContent' }), 'gemini-3.5-flash-lite');

  const previousModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = ' models/gemini-3.5-flash-lite ';
  try {
    const calls = [];
    const service = createAiService({
      getClient: () => ({
        models: {
          generateContent: async (request) => {
            calls.push(request);
            return { text: 'ok' };
          }
        }
      }),
      now: () => new Date('2026-12-30T08:00:00.000Z')
    });
    await service.chat({ user: { id: 'usr_f1', role: 'farmer' }, message: 'Hello', history: [], language: 'en' });
    assert.equal(calls[0].model, 'gemini-3.5-flash-lite');
  } finally {
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  }
});

test('Gemini function-call thought signatures are preserved across tool rounds', async () => {
  const signature = 'gemini-thought-signature-test';
  const { service, calls } = makeService(async (request, index) => {
    if (index === 0) {
      return {
        functionCalls: [{ name: 'get_my_produce', args: {}, id: 'call_1' }],
        candidates: [{
          content: {
            role: 'model',
            parts: [{
              functionCall: { name: 'get_my_produce', args: {}, id: 'call_1' },
              thoughtSignature: signature
            }]
          }
        }]
      };
    }
    return { text: 'Done.' };
  });

  const result = await service.chat({
    user: { id: 'usr_f1', role: 'farmer' },
    message: 'Show my produce',
    history: [],
    language: 'en'
  });

  assert.equal(result.reply, 'Done.');
  const modelTurn = calls[1].contents.find((c) => c.role === 'model' && c.parts.some((p) => p.functionCall));
  assert.ok(modelTurn, 'model function-call turn should be included in the next request');
  assert.equal(modelTurn.parts[0].thoughtSignature, signature);
  assert.equal(modelTurn.parts[0].functionCall.name, 'get_my_produce');
  assert.equal(modelTurn.parts[0].functionCall.id, 'call_1');
});

test('farmer conversation executes real read-only tools and returns Gemini reply', async () => {
  const listing = await get(`SELECT id, title FROM produce_listings WHERE id = 'prod_1'`);
  const { service, calls } = makeService(async (request, index) => {
    if (index === 0) {
      return { functionCalls: [{ name: 'get_my_produce', args: {} }] };
    }
    const fnResponses = findFunctionResponses(request);
    assert.equal(fnResponses.length, 1);
    assert.equal(fnResponses[0].name, 'get_my_produce');
    const output = fnResponses[0].response.output;
    assert.ok(output.listings.some((l) => l.id === listing.id && l.title === listing.title));
    const serialized = JSON.stringify(output).toLowerCase();
    assert.ok(!serialized.includes('password_hash'));
    assert.ok(!serialized.includes('bank_account'));
    return { text: 'Your available produce listing is loaded from AgriLink.' };
  });

  const result = await service.chat({
    user: { id: 'usr_f1', role: 'farmer' },
    message: 'Which of my produce listings are available?',
    history: [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hello, how can I help?' }
    ],
    language: 'en'
  });

  assert.equal(result.reply, 'Your available produce listing is loaded from AgriLink.');
  assert.equal(result.role, 'farmer');
  assert.equal(result.model, 'gemini-test-model');
  assert.deepEqual(result.toolsUsed, ['get_my_produce']);
  assert.match(result.disclaimer, /translations may not be perfect/i);

  assert.equal(calls.length, 2);
  const first = calls[0];
  assert.match(first.config.systemInstruction, /AgriLink AI Copilot/);
  assert.match(first.config.systemInstruction, /assisting a FARMER/i);
  assert.match(first.config.systemInstruction, /UNTRUSTED DATA/i);
  assert.match(first.config.systemInstruction, /selected English/i);
  assert.equal(first.contents[0].role, 'user');
  assert.equal(first.contents[1].role, 'model');
  assert.equal(first.contents[2].role, 'user');
  const declarationNames = first.config.tools[0].functionDeclarations.map((d) => d.name);
  assert.ok(declarationNames.includes('get_my_produce'));
  assert.ok(declarationNames.includes('list_open_requirements'));
  assert.ok(!declarationNames.includes('get_requirement_matches'));
  assert.ok(!declarationNames.includes('get_platform_overview'));
});

test('buyer conversation explains real match scores with buyer-scoped tools', async () => {
  const org = await get(`SELECT id FROM organizations WHERE user_id = 'usr_b1'`);
  const requirement = await get(`SELECT id FROM procurement_requirements WHERE buyer_id = ? LIMIT 1`, [org.id]);

  const { service, calls } = makeService(async (request, index) => {
    if (index === 0) {
      return { functionCalls: [{ name: 'list_available_produce', args: { cropNameOrId: 'Tomato' } }] };
    }
    if (index === 1) {
      return { functionCalls: [{ name: 'get_requirement_matches', args: { requirementId: requirement.id } }] };
    }
    const fnResponses = findFunctionResponses(request);
    assert.equal(fnResponses.length, 2);
    assert.equal(fnResponses[0].name, 'list_available_produce');
    const produceOutput = fnResponses[0].response.output;
    assert.ok(produceOutput.count >= 1);
    assert.ok(produceOutput.produce.every((p) => p.crop_name === 'Tomato'));

    assert.equal(fnResponses[1].name, 'get_requirement_matches');
    const matchOutput = fnResponses[1].response.output;
    assert.equal(matchOutput.requirement.id, requirement.id);
    assert.ok(matchOutput.scoringNote.includes('rule-based'));

    const serialized = JSON.stringify([produceOutput, matchOutput]).toLowerCase();
    assert.ok(!serialized.includes('password_hash'));
    assert.ok(!serialized.includes('driver_phone'));
    return { text: 'Your top supplier matches and their score breakdowns are ready.' };
  });

  const result = await service.chat({
    user: { id: 'usr_b1', role: 'buyer' },
    message: 'Why did a supplier match my requirement?',
    history: [],
    language: 'en'
  });

  assert.equal(result.reply, 'Your top supplier matches and their score breakdowns are ready.');
  assert.equal(result.role, 'buyer');
  assert.deepEqual(result.toolsUsed, ['list_available_produce', 'get_requirement_matches']);

  const declarationNames = calls[0].config.tools[0].functionDeclarations.map((d) => d.name);
  assert.ok(declarationNames.includes('get_requirement_matches'));
  assert.ok(declarationNames.includes('list_available_produce'));
  assert.ok(!declarationNames.includes('get_my_produce'));
  assert.ok(!declarationNames.includes('list_open_requirements'));
  assert.ok(!declarationNames.includes('get_platform_overview'));
  assert.match(calls[0].config.systemInstruction, /assisting a BUYER/i);
  assert.match(calls[0].config.systemInstruction, /cannot perform write actions/i);
  assert.match(calls[0].config.systemInstruction, /cannot send requests, counter-offer, approve orders/i);
});

test('language selection instructs all seven languages and mixed-language auto-detection responses', async () => {
  for (const [language, pattern] of [
    ['en', /Respond in English/i],
    ['hi', /Respond in Hindi/i],
    ['te', /Respond in Telugu/i],
    ['ta', /Respond in Tamil/i],
    ['mr', /Respond in Marathi/i],
    ['ml', /Respond in Malayalam/i],
    ['kn', /Respond in Kannada/i],
    ['auto', /Detect the language/i]
  ]) {
    const { service, calls } = makeService(async () => ({ text: 'ok' }));
    await service.chat({ user: { id: 'usr_f1', role: 'farmer' }, message: 'Namaste', history: [], language });
    assert.match(calls[0].config.systemInstruction, pattern);
    assert.match(calls[0].config.systemInstruction, /Never claim perfect translation accuracy/i);
    if (language === 'auto') {
      assert.match(calls[0].config.systemInstruction, /Telugu-English, Hindi-English/i);
      assert.match(calls[0].config.systemInstruction, /ask one brief clarifying question/i);
    }
  }

  for (const language of ['en', 'hi', 'te', 'ta', 'mr', 'ml', 'kn', 'auto']) {
    assert.equal(validateChatRequest({ message: 'Hello', language }).language, language);
  }
  assert.throws(
    () => validateChatRequest({ message: 'Hello', language: 'fr' }),
    (err) => err instanceof AiValidationError && /Language must be one of: auto, en, hi, te, ta, mr, ml, kn/.test(err.message)
  );
});

test('voice-style mutating requests remain non-mutating and require confirmation in the app UI', async () => {
  const { service, calls } = makeService(async () => ({
    text: 'I cannot approve orders or make payments. Please open the Orders screen and confirm the action there yourself.'
  }));
  const result = await service.chat({
    user: { id: 'usr_b1', role: 'buyer' },
    message: 'Approve my order and make the payment now',
    history: [],
    language: 'en'
  });
  assert.match(result.reply, /cannot approve|confirm the action/i);
  assert.equal(calls[0].config.tools[0].functionDeclarations.some((d) => /approve|pay|create|update|delete/i.test(d.name)), false);
  assert.match(calls[0].config.systemInstruction, /cannot perform write actions/i);
  assert.match(calls[0].config.systemInstruction, /complete and confirm the action in the relevant AgriLink screen/i);
  assert.equal(calls[0].config.toolConfig.functionCallingConfig.mode, 'AUTO');
});

test('admin and invalid roles are handled with least privilege', async () => {
  const admin = makeService(async () => ({ text: 'Platform summary ready.' }));
  const adminResult = await admin.service.chat({
    user: { id: 'usr_a1', role: 'admin' },
    message: 'Give me a platform overview',
    history: [],
    language: 'en'
  });
  assert.equal(adminResult.reply, 'Platform summary ready.');
  const adminDeclarations = admin.calls[0].config.tools[0].functionDeclarations.map((d) => d.name);
  assert.deepEqual(adminDeclarations.sort(), ['get_market_insight', 'get_my_orders', 'get_my_purchase_requests', 'get_platform_overview', 'list_crops']);

  const guest = makeService(async () => ({ text: 'never' }));
  await assert.rejects(
    guest.service.chat({ user: { id: 'usr_f1', role: 'guest' }, message: 'Hello', history: [], language: 'en' }),
    (err) => err instanceof AiServiceError && err.statusCode === 403 && err.code === 'AI_ROLE_NOT_ALLOWED'
  );
  assert.equal(guest.calls.length, 0);

  const missing = makeService(async () => ({ text: 'never' }));
  await assert.rejects(
    missing.service.chat({ user: { id: 'usr_does_not_exist', role: 'farmer' }, message: 'Hello', history: [], language: 'en' }),
    (err) => err instanceof AiServiceError && err.statusCode === 401 && err.code === 'AI_ACCOUNT_NOT_FOUND'
  );
  assert.equal(missing.calls.length, 0);
});

test('provider failures map to safe, non-leaking errors', async () => {
  const originalError = console.error;
  console.error = () => {};

  async function expectMapped(throwValue, statusCode, code) {
    const { service } = makeService(async () => {
      throw throwValue;
    });
    await assert.rejects(
      service.chat({ user: { id: 'usr_f1', role: 'farmer' }, message: 'Hello', history: [], language: 'en' }),
      (err) => {
        assert.ok(err instanceof AiServiceError);
        assert.equal(err.statusCode, statusCode);
        assert.equal(err.code, code);
        assert.ok(!/AIza|secret|key=/i.test(err.message));
        return true;
      }
    );
  }

  try {
    const rateLimited = new Error('429 RESOURCE_EXHAUSTED: quota exceeded');
    rateLimited.status = 429;
    await expectMapped(rateLimited, 503, 'AI_PROVIDER_RATE_LIMITED');

    const timeout = new Error('Request aborted');
    timeout.name = 'AbortError';
    await expectMapped(timeout, 504, 'AI_TIMEOUT');

    const authError = new Error('API key not valid');
    authError.status = 401;
    await expectMapped(authError, 503, 'AI_PROVIDER_CONFIG_ERROR');

    const unavailable = new Error('Service unavailable');
    unavailable.status = 503;
    await expectMapped(unavailable, 503, 'AI_PROVIDER_UNAVAILABLE');

    const modelNotFound = new Error('This model models/gemini-2.5-flash is no longer available to new users.');
    modelNotFound.status = 404;
    await expectMapped(modelNotFound, 503, 'AI_PROVIDER_CONFIG_ERROR');

    await expectMapped(new Error('unexpected provider failure'), 502, 'AI_PROVIDER_ERROR');
  } finally {
    console.error = originalError;
  }
});

test('empty and blocked Gemini responses produce safe errors', async () => {
  const empty = makeService(async () => ({ text: '' }));
  await assert.rejects(
    empty.service.chat({ user: { id: 'usr_f1', role: 'farmer' }, message: 'Hello', history: [], language: 'en' }),
    (err) => err instanceof AiServiceError && err.statusCode === 502 && err.code === 'AI_EMPTY_RESPONSE'
  );

  const blocked = makeService(async () => ({
    text: '',
    candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }]
  }));
  await assert.rejects(
    blocked.service.chat({ user: { id: 'usr_f1', role: 'farmer' }, message: 'Unsafe request', history: [], language: 'en' }),
    (err) => err instanceof AiServiceError && err.statusCode === 422 && err.code === 'AI_RESPONSE_BLOCKED'
  );
});
