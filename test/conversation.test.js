// Conversation trigger: pure helpers and node methods with a fake n8n context (no API calls). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const c = require('../dist/nodes/PaperOfficeAiConversationTrigger/conversation.js');
const { PaperOfficeAiConversationTrigger } = require('../dist/nodes/PaperOfficeAiConversationTrigger/PaperOfficeAiConversationTrigger.node.js');

const AGENT = 'pa_qa_in_r261121_keinagent';
const ev = (type) => ({
	event_type: type, event_id: 'e'.repeat(32), timestamp: '2026-11-21T10:05:00Z', subscription_id: 9,
	data: {
		conversation_id: 'cv_' + 'a'.repeat(32), agent_uuid: AGENT, agent_name: 'QA', channel: 'webchat', direction: 'inbound', language: 'de', country: 'DE', city: null,
		contact: { phone: '+4930123', email: null, name: 'Max', company: null, recognized: true, contact_id: 'c1' },
		started_at: '2026-11-21T10:00:00Z', occurred_at: '2026-11-21T10:05:00Z', ended_at: '2026-11-21T10:05:00Z', duration_s: 300, outcome: 'resolved', summary: 'x'.repeat(5000), transcript_url: null, ended_by: 'caller', is_test: true,
	},
});
const sign = (secret, raw) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

function ctx({ params = {}, calls = [], reply = () => ({ statusCode: 200, body: {} }), staticData = {}, req = {}, headers = {} } = {}) {
	const res = { code: 200, sent: null, status(n) { this.code = n; return this; }, json(b) { this.sent = b; return this; } };
	return {
		res, staticData, calls,
		getNode: () => ({ name: 'T', type: 'paperOfficeAiConversationTrigger', typeVersion: 1, parameters: {} }),
		getNodeParameter: (n, d) => (n in params ? params[n] : d),
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => 'https://n8n.example/webhook/abc',
		getRequestObject: () => req,
		getResponseObject: () => res,
		getHeaderData: () => headers,
		getBodyData: () => (req.rawBody ? JSON.parse(req.rawBody.toString()) : {}),
		helpers: { httpRequestWithAuthentication: async (_c, r) => { calls.push(r); return reply(r); } },
	};
}

test('filters: empty → none, agents comma separated and deduplicated, invalid agent/channel throw', () => {
	assert.deepEqual(c.buildFilters('', ''), {});
	assert.deepEqual(c.buildFilters(' ' + AGENT + ' , pa_b ,' + AGENT, 'sms'), { agent_uuids: [AGENT, 'pa_b'], channels: ['sms'] });
	assert.throws(() => c.buildFilters('pa_ä', ''), /Agent ID is not valid/);
	assert.throws(() => c.buildFilters('', 'fax'), /phone, webchat or sms/);
});

test('signature: valid, tampered body, wrong format, empty secret', () => {
	const raw = Buffer.from(JSON.stringify(ev('conversation.started')));
	assert.equal(c.signatureOk('s3', raw, sign('s3', raw)), true);
	assert.equal(c.signatureOk('s3', Buffer.concat([raw, Buffer.from(' ')]), sign('s3', raw)), false);
	assert.equal(c.signatureOk('s3', raw, 'sha1=abc'), false);
	assert.equal(c.signatureOk('', raw, sign('', raw)), false);
});

test('mapEvent: own event only, ended fields, summary capped at 4000', () => {
	assert.equal(c.mapEvent({ event_type: 'test.ping' }, 'conversation.started'), null);
	assert.equal(c.mapEvent(ev('conversation.started'), 'conversation.ended'), null);
	const s = c.mapEvent(ev('conversation.started'), 'conversation.started');
	assert.equal(s.agentId, AGENT); assert.equal(s.contactRecognized, true); assert.equal(s.endedAt, undefined); assert.equal(s.isTest, true);
	assert.equal(c.mapEvent({ event_type: 'conversation.started', event_id: 'x', data: { conversation_id: 'cv_1' } }, 'conversation.started').isTest, null);
	const e = c.mapEvent(ev('conversation.ended'), 'conversation.ended');
	assert.equal(e.durationSeconds, 300); assert.equal(e.endedBy, 'caller'); assert.equal(e.summary.length, 4000); assert.equal(e.eventId, 'e'.repeat(32));
});

test('create: subscribe body with secret and filters, stores id and secret', async () => {
	const n = new PaperOfficeAiConversationTrigger();
	const t = ctx({ params: { event: 'conversation.ended', agentIds: AGENT, channel: 'phone' }, reply: () => ({ statusCode: 200, body: { status: 'success', subscription_id: 41 } }) });
	assert.equal(await n.webhookMethods.default.create.call(t), true);
	const r = t.calls[0];
	assert.equal(r.method, 'POST'); assert.equal(r.url, 'https://api.paperoffice.ai/latest/webhooks/subscribe');
	assert.deepEqual(r.body.events, ['conversation.ended']); assert.deepEqual(r.body.filters, { agent_uuids: [AGENT], channels: ['phone'] });
	assert.equal(r.body.url, 'https://n8n.example/webhook/abc'); assert.match(r.body.secret, /^[0-9a-f]{64}$/);
	assert.equal(t.staticData.subscriptionId, 41); assert.equal(t.staticData.secret, r.body.secret);
});

test('create: no filters → no filters key; invalid filter → error without API call; WEBHOOK_UNKNOWN_EVENT → clear message', async () => {
	const n = new PaperOfficeAiConversationTrigger();
	const t = ctx({ params: { event: 'conversation.started' }, reply: () => ({ statusCode: 200, body: { id: 5, secret: 'srv' } }) });
	await n.webhookMethods.default.create.call(t);
	assert.equal('filters' in t.calls[0].body, false); assert.equal(t.staticData.secret, 'srv');
	const bad = ctx({ params: { event: 'conversation.started', channel: 'fax' } });
	await assert.rejects(n.webhookMethods.default.create.call(bad), /phone, webchat or sms/); assert.equal(bad.calls.length, 0);
	const unk = ctx({ params: { event: 'conversation.started' }, reply: () => ({ statusCode: 400, body: { status: 'error', error_code: 'WEBHOOK_UNKNOWN_EVENT', message: 'unknown event' } }) });
	await assert.rejects(n.webhookMethods.default.create.call(unk), /does not send conversation events to webhooks yet/);
});

test('checkExists / delete', async () => {
	const n = new PaperOfficeAiConversationTrigger();
	assert.equal(await n.webhookMethods.default.checkExists.call(ctx()), false);
	const list = { subscriptions: [{ id: 41, url: 'https://n8n.example/…/abc', is_active: 1, deleted_at: null }, { id: 43, is_active: 0 }] };
	assert.equal(await n.webhookMethods.default.checkExists.call(ctx({ staticData: { subscriptionId: 41 }, reply: () => ({ statusCode: 200, body: list }) })), true);
	assert.equal(await n.webhookMethods.default.checkExists.call(ctx({ staticData: { subscriptionId: 43 }, reply: () => ({ statusCode: 200, body: list }) })), false);
	const gone = ctx({ staticData: { subscriptionId: 42, secret: 'x' }, reply: () => ({ statusCode: 200, body: list }) });
	assert.equal(await n.webhookMethods.default.checkExists.call(gone), false); assert.deepEqual(gone.staticData, {});
	const del = ctx({ staticData: { subscriptionId: 41, secret: 'x' }, reply: () => ({ statusCode: 404, body: { status: 'error' } }) });
	assert.equal(await n.webhookMethods.default.delete.call(del), true); assert.deepEqual(del.calls[0].body, { subscription_id: 41 }); assert.deepEqual(del.staticData, {});
	const fail = ctx({ staticData: { subscriptionId: 41 }, reply: () => ({ statusCode: 500, body: { status: 'error' } }) });
	assert.equal(await n.webhookMethods.default.delete.call(fail), false); assert.equal(fail.staticData.subscriptionId, 41);
});

test('webhook: valid signature → item, test.ping → no item, bad or missing signature → 401', async () => {
	const n = new PaperOfficeAiConversationTrigger();
	const raw = Buffer.from(JSON.stringify(ev('conversation.ended')));
	const ok = await n.webhook.call(ctx({ params: { event: 'conversation.ended' }, staticData: { secret: 's' }, req: { rawBody: raw }, headers: { 'x-paperoffice-signature': sign('s', raw) } }));
	assert.equal(ok.workflowData[0][0].json.conversationId, 'cv_' + 'a'.repeat(32));
	const pingRaw = Buffer.from('{"event_type":"test.ping"}');
	const ping = await n.webhook.call(ctx({ params: { event: 'conversation.ended' }, staticData: { secret: 's' }, req: { rawBody: pingRaw }, headers: { 'x-paperoffice-signature': sign('s', pingRaw) } }));
	assert.equal(ping.workflowData, undefined);
	const t = ctx({ params: { event: 'conversation.ended' }, staticData: { secret: 's' }, req: { rawBody: raw }, headers: { 'x-paperoffice-signature': sign('other', raw) } });
	assert.deepEqual(await n.webhook.call(t), { noWebhookResponse: true }); assert.equal(t.res.code, 401);
	const t2 = ctx({ params: { event: 'conversation.ended' }, staticData: { secret: 's' }, req: {}, headers: {} });
	await n.webhook.call(t2); assert.equal(t2.res.code, 401);
});
