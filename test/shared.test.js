// Unit tests for the pure helpers (no API calls). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../dist/nodes/PaperOfficeAi/shared.js');

test('mapInvoice reads object-form suggested_fields and skips VALUE_MISSING', () => {
	const job = {
		result: {
			pages_idp: [
				{ suggested_fields: { _invoice_number: { value: 'X' } } },
				{
					suggested_fields: {
						_invoice_number: { value: 'VA-2026-1034' },
						_invoice_date: { value: '09.10.2026', value_raw: '2026-10-09' },
						_total_amount: { value: '6.012,48 EUR', value_raw: '6012.48' },
						_creditor_iban: { value: 'DE50 9999 0000 0012 3456 78' },
						_supplier_vat_id: { value: 'VALUE_MISSING' },
					},
					__document__data__idp__missing_required_count: 0,
				},
			],
		},
	};
	const out = s.mapInvoice(job);
	assert.equal(out.invoiceNumber, 'VA-2026-1034');
	assert.equal(out.invoiceDate, '2026-10-09');
	assert.equal(out.totalAmount, 6012.48);
	assert.equal(out.iban, 'DE50 9999 0000 0012 3456 78');
	assert.equal(out.supplierVatId, null);
	assert.equal(out.missingRequiredCount, 0);
});

test('mapInvoice reads array-form suggested_fields', () => {
	const out = s.mapInvoice({ result: { pages_idp: [{ suggested_fields: [{ key: '_invoice_number', value: 'A-1' }, { category: '_currency', value: 'EUR' }] }] } });
	assert.equal(out.invoiceNumber, 'A-1');
	assert.equal(out.currency, 'EUR');
});

test('mapInvoice without result returns nulls', () => {
	const out = s.mapInvoice({});
	assert.equal(out.invoiceNumber, null);
	assert.equal(out.totalAmount, null);
});

test('flatFields strips leading underscores and VALUE_MISSING', () => {
	const out = s.flatFields({ result: { pages_idp: [{ suggested_fields: { _order_number: { value: 'PO-1' }, _x: { value: 'VALUE_MISSING' } } }] } });
	assert.deepEqual(out, { order_number: 'PO-1' });
});

test('redactedPdfUrl accepts only the API host', () => {
	assert.equal(s.redactedPdfUrl({ anonymized_pdf: ['https://api.paperoffice.ai/latest/x.pdf'] }), 'https://api.paperoffice.ai/latest/x.pdf');
	assert.throws(() => s.redactedPdfUrl({ anonymized_pdf: 'https://evil.example/x.pdf' }), /does not point/);
	assert.throws(() => s.redactedPdfUrl({}), /without a download link/);
});

test('formatError and keyHint', () => {
	assert.equal(s.formatError({ message: 'Nope', code: 'X1', job_id: 'j' }, 400), '[400] Nope (error code: X1) (job ID: j)');
	assert.match(s.keyHint(401), /Create a User token/);
	assert.equal(s.keyHint(500), '');
});

test('keyHint keeps API codes on 403 (0.3.1)', () => {
	assert.equal(s.keyHint(403, { success: false, code: 'PLAN_REQUIRED', message: 'Plan needed' }), '');
	assert.equal(s.keyHint(403, { error: 'INBOUND_MAIL_NOT_ENABLED', message: 'Inbound mail is off' }), '');
	assert.equal(s.keyHint(403, { error_code: 'MODULE_ACCESS_DENIED' }), '');
	assert.match(s.keyHint(403, {}), /Create a User token/);
	assert.match(s.keyHint(403, { code: 'AUTH_FAILED' }), /Create a User token.*\(error code: AUTH_FAILED\)/);
	assert.match(s.keyHint(403, { code: 'TOKEN_TYPE_NOT_ALLOWED' }), /Create a User token/);
	assert.match(s.keyHint(401, { code: 'PLAN_REQUIRED' }), /Create a User token.*PLAN_REQUIRED/);
	assert.equal(s.keyHint(403, { code: 'not a code' }).length > 0, true);
	assert.equal(s.formatError({ error: 'INBOUND_MAIL_NOT_ENABLED', message: 'Inbound mail is off' }, 403), '[403] Inbound mail is off (error code: INBOUND_MAIL_NOT_ENABLED)');
	assert.equal(s.formatError({ error: 'PLAN_REQUIRED' }, 403), '[403] PLAN_REQUIRED');
	assert.equal(s.apiCodeOf({ error: 'lower case text' }), '');
});

test('jobStatusOf and isFinal', () => {
	assert.equal(s.jobStatusOf({ job_status: 'COMPLETED' }), 'completed');
	assert.equal(s.isFinal('processing'), false);
	assert.equal(s.isFinal('failed'), true);
});

test('buildMultipart puts fields and file in the body', () => {
	const m = s.buildMultipart({ workspace_id: 7, empty: '' }, { fieldName: 'file', buffer: Buffer.from('%PDF-1.4'), fileName: 'a"b.pdf', mimeType: 'application/pdf' });
	const text = m.body.toString('utf8');
	assert.match(m.contentType, /^multipart\/form-data; boundary=/);
	assert.match(text, /name="workspace_id"\r\n\r\n7\r\n/);
	assert.doesNotMatch(text, /name="empty"/);
	assert.match(text, /filename="a_b.pdf"/);
	assert.match(text, /%PDF-1\.4/);
});

test('withoutBilling removes billing blocks', () => {
	assert.deepEqual(s.withoutBilling({ a: 1, _billing: {}, _billing_summary: {} }), { a: 1 });
});

test('redactedName and isPdf', () => {
	assert.equal(s.redactedName('Invoice 1.pdf'), 'Invoice 1_redacted.pdf');
	assert.equal(s.isPdf(Buffer.from('%PDF-1.7')), true);
	assert.equal(s.isPdf(Buffer.from('{"a":1}')), false);
});

// ── 0.3.0: HTTP 429 and 402 ──
const { apiRequest } = require('../dist/nodes/PaperOfficeAi/GenericFunctions.js');
const { PLAN_MESSAGE } = require('../dist/nodes/PaperOfficeAiConversationTrigger/conversation.js');

test('parseRetryAfter: seconds, decimals, HTTP date, missing or invalid', () => {
	const now = Date.parse('2026-12-02T10:00:00Z');
	assert.equal(s.parseRetryAfter('30', now), 30);
	assert.equal(s.parseRetryAfter(['7'], now), 7);
	assert.equal(s.parseRetryAfter('1.2', now), 2);
	assert.equal(s.parseRetryAfter('Wed, 02 Dec 2026 10:01:00 GMT', now), 60);
	assert.equal(s.parseRetryAfter('Wed, 02 Dec 2026 09:00:00 GMT', now), 0);
	assert.equal(s.parseRetryAfter(undefined, now), null);
	assert.equal(s.parseRetryAfter('soon', now), null);
	assert.equal(s.parseRetryAfter('-5', now), null);
});

test('decide429: short wait once, never twice, long or missing wait fails at once, polls never resend', () => {
	assert.deepEqual(s.decide429('0', 0), { retry: true, waitMs: 0, message: '' });
	assert.deepEqual(s.decide429('120', 0), { retry: true, waitMs: 120000, message: '' });
	const again = s.decide429('120', 1);
	assert.equal(again.retry, false);
	assert.match(again.message, /again after a wait of 120 seconds/);
	assert.deepEqual(s.decide429('121', 0), { retry: false, waitMs: 0, message: s.RATE_LIMIT_MESSAGE });
	assert.deepEqual(s.decide429(undefined, 0), { retry: false, waitMs: 0, message: s.RATE_LIMIT_MESSAGE });
	assert.match(s.RATE_LIMIT_MESSAGE, /no credits left/);
	assert.match(s.RATE_LIMIT_MESSAGE, /temporarily blocked/);
	const poll = s.decide429('5', 0, false);
	assert.equal(poll.retry, false);
	assert.match(poll.message, /next poll tries again/);
});

test('402: fixed PLAN_402 text, no server text or amounts, only a code-like error code', () => {
	const body = { message: 'Balance 3.20 EUR, needs 12.50 EUR', code: 'INSUFFICIENT_CREDITS' };
	assert.equal(s.formatError(body, 402), '[402] ' + s.PLAN_402 + ' (error code: INSUFFICIENT_CREDITS)');
	assert.equal(s.formatError({ message: 'x', code: 'needs 12.50 EUR' }, 402), '[402] ' + s.PLAN_402);
	assert.deepEqual(s.errorDetails(body, 402, 'm'), { message: 'm', code: 'INSUFFICIENT_CREDITS' });
	assert.deepEqual(s.errorDetails({ message: 'x' }, 429, 'm'), { message: 'm' });
	assert.deepEqual(s.errorDetails({ message: 'x' }, 500, 'm'), { message: 'x' });
	assert.equal(PLAN_MESSAGE, s.PLAN_402);
});

test('bodyProblem, compact, rows/pollId, clampInt, arrayFrom, pdfName', () => {
	assert.equal(s.bodyProblem({ success: true }), '');
	assert.equal(s.bodyProblem({ success: false, message: 'No', code: 'X_Y' }), '[200] No (error code: X_Y)');
	assert.deepEqual(s.compact({ a: ' x ', b: '', c: null, d: undefined, e: 0 }), { a: 'x', e: 0 });
	assert.deepEqual(s.rows([{ id: 1, updated_at: 't' }, { id: 2, created_at: 'c' }, { name: 'no id' }, 'x'], 'id', 'updated_at').map((r) => r._pollId), ['1@t', '2@c']);
	assert.equal(s.pollId({ id: 0 }, 'id'), '0');
	assert.equal(s.clampInt('', 10, 1, 100), 10);
	assert.equal(s.clampInt('250', 10, 1, 100), 100);
	assert.deepEqual(s.arrayFrom('a, b,,c'), ['a', 'b', 'c']);
	assert.throws(() => s.arrayFrom('[1,', 'Fields'), /Fields must be a JSON array/);
	assert.equal(s.pdfName("attachment; filename*=UTF-8''DPA%20Ex.pdf", 'F'), 'DPA Ex.pdf');
	assert.equal(s.pdfName('attachment; filename="a/b"', 'F'), 'a_b.pdf');
	assert.equal(s.pdfName('', 'PaperOffice_TOM'), 'PaperOffice_TOM.pdf');
});

function apiCtx(replies) {
	const calls = [];
	return {
		calls,
		getNode: () => ({ name: 'P', type: 'paperOfficeAi', typeVersion: 1, parameters: {} }),
		helpers: {
			httpRequestWithAuthentication: async (_c, r) => {
				calls.push(r);
				return replies[Math.min(calls.length, replies.length) - 1];
			},
		},
	};
}
const r429 = (retryAfter) => ({ statusCode: 429, body: { message: 'Too many' }, headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter } });
const ok = { statusCode: 200, body: { success: true, value: 1 }, headers: {} };

test('apiRequest 429: Retry-After 0 resends once and succeeds', async () => {
	const ctx = apiCtx([r429('0'), ok]);
	const res = await apiRequest.call(ctx, 'GET', '/x');
	assert.equal(ctx.calls.length, 2);
	assert.equal(res.body.value, 1);
});

test('apiRequest 429: without Retry-After one call and a clear error', async () => {
	const ctx = apiCtx([r429(undefined), ok]);
	await assert.rejects(apiRequest.call(ctx, 'GET', '/x'), (err) => err.message === s.RATE_LIMIT_MESSAGE && err.httpCode === '429');
	assert.equal(ctx.calls.length, 1);
});

test('apiRequest 429: Retry-After above 120 s is not waited for', async () => {
	const ctx = apiCtx([r429('600'), ok]);
	await assert.rejects(apiRequest.call(ctx, 'GET', '/x'), /no credits left/);
	assert.equal(ctx.calls.length, 1);
});

test('apiRequest 429: a second 429 after the wait fails after exactly 2 calls', async () => {
	const ctx = apiCtx([r429('0'), r429('0'), ok]);
	await assert.rejects(apiRequest.call(ctx, 'GET', '/x'), /again after a wait of 0 seconds/);
	assert.equal(ctx.calls.length, 2);
});

test('apiRequest 429: retry429 false (poll) makes one call', async () => {
	const ctx = apiCtx([r429('0'), ok]);
	await assert.rejects(apiRequest.call(ctx, 'GET', '/x', { retry429: false }), /next poll tries again/);
	assert.equal(ctx.calls.length, 1);
});

test('apiRequest 402: error shows PLAN_402, never the amount from the server', async () => {
	const ctx = apiCtx([{ statusCode: 402, body: { message: 'Balance 3.20 EUR, needs 12.50 EUR', code: 'INSUFFICIENT_CREDITS' }, headers: {} }]);
	await assert.rejects(apiRequest.call(ctx, 'POST', '/x', { body: { a: 1 } }), (err) => {
		const all = JSON.stringify({ message: err.message, description: err.description, cause: err.cause, context: err.context });
		assert.ok(err.message.includes(s.PLAN_402));
		assert.equal(/12\.50|3\.20|EUR/.test(all), false, all);
		return true;
	});
});

test('apiRequest successFalse: HTTP 200 with success:false only fails when asked', async () => {
	const bad = { statusCode: 200, body: { success: false, message: 'Not allowed', code: 'NOPE_CODE' }, headers: {} };
	const res = await apiRequest.call(apiCtx([bad]), 'GET', '/x');
	assert.equal(res.body.success, false);
	await assert.rejects(apiRequest.call(apiCtx([bad]), 'GET', '/x', { successFalse: true }), /Not allowed \(error code: NOPE_CODE\)/);
});
