// Apps added in 0.3.0: request builders, result shapes, trigger events and node wiring with fake n8n contexts (no API calls). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { NodeHelpers } = require('n8n-workflow');
const a = require('../dist/nodes/PaperOfficeAi/apps.js');
const { describe } = require('../dist/nodes/PaperOfficeAi/AppsDescription.js');
const { PaperOfficeAi } = require('../dist/nodes/PaperOfficeAi/PaperOfficeAi.node.js');
const { PaperOfficeAiTrigger } = require('../dist/nodes/PaperOfficeAiTrigger/PaperOfficeAiTrigger.node.js');

const op = (resource, operation) => {
	const found = a.findOperation(resource, operation);
	assert.ok(found, resource + '.' + operation);
	return found;
};
const ev = (value) => {
	const found = a.findEvent(value);
	assert.ok(found, value);
	return found;
};

test('operation and event counts per app', () => {
	const count = {};
	for (const o of a.APP_OPERATIONS) count[o.resource] = (count[o.resource] || 0) + 1;
	assert.deepEqual(count, { capture: 1, invoice: 1, compliance: 4, helpdesk: 9, contact: 7, analytics: 1, form: 4, appointment: 9 });
	assert.equal(a.APP_OPERATIONS.length, 36);
	assert.equal(a.TRIGGER_EVENTS.length, 15);
});

test('every field has a help text, every locale is one of the 21 offered languages', () => {
	for (const o of a.APP_OPERATIONS) for (const f of o.fields) assert.ok(f.help && f.help.length > 3, o.value + '.' + f.key);
	for (const e of a.TRIGGER_EVENTS) for (const f of e.fields) assert.ok(f.help && f.help.length > 3, e.value + '.' + f.key);
	const langs = a.LOCALES.map(([code]) => code.slice(0, 2)).sort();
	assert.deepEqual(langs, ['ar', 'bg', 'cs', 'da', 'de', 'en', 'es', 'fi', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'ru', 'sr', 'sv', 'tr', 'zh']);
});

test('describe: one sentence without final period, several sentences keep it', () => {
	assert.equal(describe('The status.'), 'The status');
	assert.equal(describe('Empty uses the default. Really.'), 'Empty uses the default. Really.');
	assert.equal(describe('The deal value as a number, for example 1200.50.'), 'The deal value as a number, for example 1200.50');
});

test('capture: import status request and empty result', () => {
	const o = op('capture', 'getImportStatus');
	assert.deepEqual(o.build({ job_id: ' j1 ' }), { method: 'GET', path: '/import/import-status', qs: { job_id: 'j1' } });
	assert.deepEqual(o.shape({ data: {} }, {}), []);
	assert.deepEqual(o.shape({ data: { job_id: 'j1', status: 'completed', _billing: { credits: 1 } } }, {}), [{ job_id: 'j1', status: 'completed' }]);
});

test('invoice search: workspace or all workspaces, limit clamp, folder rows dropped', () => {
	const o = op('invoice', 'search');
	const all = o.build({ search: 'INV-1', limit: 500 });
	assert.equal(all.path, '/documents/documents-list');
	assert.deepEqual(all.body, {
		document_type: 'invoice', flatten_folders: 1, page: 1, search: 'INV-1', limit: 100, sort: 'created_datetime', order: 'DESC', overview_mode: 'all_workspaces',
	});
	const ws = o.build({ search: 'x', limit: 0, workspace_id: 7 });
	assert.equal(ws.body.workspace_id, 7);
	assert.equal(ws.body.overview_mode, undefined);
	assert.equal(ws.body.limit, 1);
	const out = o.shape({ documents: [{ pofid: 'p1', documents_id: 1 }, { pofid: 'f', documents_id: 2, _is_folder_row: true }, { documents_id: 3 }] }, {});
	assert.deepEqual(out, [{ pofid: 'p1', documents_id: 1 }]);
});

test('compliance: DPA/TOM body, services required, audit log and certificates', () => {
	const dpa = op('compliance', 'generateDpa');
	assert.equal(dpa.pdf, 'PaperOffice_DPA');
	assert.equal(op('compliance', 'generateTom').build({ services: ['documents'], company_name: 'A' }).path, '/compliance/tom/generate');
	const r = dpa.build({ services: 'documents, helpdesk', company_name: ' Example S.L. ', city: '', locale: 'es_ES' });
	assert.deepEqual(r, { method: 'POST', path: '/compliance/dpa/generate', body: { company_name: 'Example S.L.', locale: 'es_ES', services: ['documents', 'helpdesk'] } });
	assert.throws(() => dpa.build({ services: [], company_name: 'A' }), /Choose at least one service/);
	const audit = op('compliance', 'exportAuditLog');
	assert.deepEqual(audit.build({ limit: 9999, start_date: '2026-11-01', action: 'update' }).body, {
		format: 'json', start_date: '2026-11-01', filters: { action: 'update' }, limit: 5000,
	});
	assert.equal(audit.build({}).body.limit, 500);
	assert.deepEqual(audit.shape({ export: { generated_at: 'g', total_records: 2, data: [{ a: 1 }, 'x'] } }, {}), [{ generated_at: 'g', total_records: 2, records: [{ a: 1 }] }]);
	const certs = op('compliance', 'searchCertificates');
	assert.deepEqual(certs.build({ limit: '' }).qs, { limit: 10 });
	assert.deepEqual(certs.shape({ certificates: [{ cert_id: 'c1' }, { name: 'no id' }] }, {}), [{ cert_id: 'c1' }]);
});

test('helpdesk: ticket requests, empty assignee unassigns, ID 0 counts as empty', () => {
	assert.deepEqual(op('helpdesk', 'createTicket').build({ subject: 'S', status: 'new', priority: 'high', enduser_id: 0, assigned_user_id: 4 }).body, {
		subject: 'S', status: 'new', priority: 'high', assigned_user_id: 4,
	});
	const assign = op('helpdesk', 'assignTicket');
	assert.deepEqual(assign.build({ ticket_id: 12, assigned_user_id: 0 }).body, { ticket_id: 12 });
	assert.deepEqual(assign.build({ ticket_id: 12, assigned_user_id: 3 }).body, { ticket_id: 12, assigned_user_id: 3 });
	assert.deepEqual(assign.shape({ success: true, assigned_user_id: null }, { ticket_id: 12 }), [{ ticket_id: 12, assigned_user_id: null }]);
	assert.deepEqual(op('helpdesk', 'updatePriority').shape({}, { ticket_id: 5, priority: 'low' }), [{ ticket_id: 5, priority: 'low' }]);
	assert.deepEqual(op('helpdesk', 'sendReply').shape({ success: true, id: 9, _billing: {} }, { ticket_id: 5 }), [{ ticket_id: 5, success: true, id: 9 }]);
	assert.deepEqual(op('helpdesk', 'searchTickets').build({ q: 'abc', limit: 3 }).qs, { q: 'abc', limit: 3 });
	assert.deepEqual(op('helpdesk', 'searchTickets').shape({ tickets: [{ id: 1 }] }, {}), [{ id: 1 }]);
	assert.deepEqual(op('helpdesk', 'searchEndCustomers').build({ search: 'ada' }).qs, { search: 'ada', limit: 10, page: 1 });
	assert.deepEqual(op('helpdesk', 'createEndCustomer').build({ email: 'a@example.com', name: 'Ada', phone: '' }).body, { email: 'a@example.com', name: 'Ada' });
});

test('contact: update keeps empty fields, activity link needs both, lead needs a name, search defaults', () => {
	assert.deepEqual(op('contact', 'updateContact').build({ id: 501, account_id: 0, email: 'n@example.com', phone: '' }).body, { id: 501, email: 'n@example.com' });
	assert.deepEqual(op('contact', 'updateCompany').build({ id: 88, city: 'Madrid' }).body, { id: 88, city: 'Madrid' });
	assert.deepEqual(op('contact', 'updateContact').shape({ data: {} }, { id: 501 }), [{ id: 501 }]);
	const act = op('contact', 'createActivity');
	assert.deepEqual(act.build({ activity_type: 'call', name: 'Call', entity_type: 'contact', entity_id: 0 }).body, { activity_type: 'call', name: 'Call' });
	assert.deepEqual(act.build({ activity_type: 'call', name: 'Call', entity_type: 'account', entity_id: 88 }).body, {
		activity_type: 'call', name: 'Call', entity_type: 'account', entity_id: 88,
	});
	assert.throws(() => op('contact', 'createLead').build({ email: 'x@example.com' }), /Enter a first or last name/);
	assert.deepEqual(op('contact', 'createDeal').build({ name: 'D', amount: 1200.5, account_id: 0 }).body, { name: 'D', amount: 1200.5 });
	assert.deepEqual(op('contact', 'search').build({ query: 'ada' }).qs, { query: 'ada', entity_type: 'all', limit: 10 });
	assert.deepEqual(op('contact', 'search').shape({ results: [{ id: 1, name: 'Ada' }] }, {}), [{ id: 1, name: 'Ada' }]);
});

test('analytics: report paths, group_by only for trends, cache and billing removed', () => {
	const o = op('analytics', 'getReport');
	assert.deepEqual(o.build({ report: 'financial_summary', period: '', workspace_id: '' }), { method: 'GET', path: '/analytics/financial-summary', qs: { period: '30d' } });
	assert.deepEqual(o.build({ report: 'trends', period: '7d', group_by: 'week', workspace_id: 3 }).qs, { period: '7d', workspace_id: 3, group_by: 'week' });
	assert.equal(o.build({ report: 'overview', group_by: 'week' }).qs.group_by, undefined);
	assert.deepEqual(o.shape({ success: true, totals: 3, metric_definitions: {}, _cache: {}, _billing: {} }, { report: 'overview' }), [{ report: 'overview', success: true, totals: 3 }]);
});

test('form: submit answers, create checks the field list, find by name', () => {
	const submit = op('form', 'submit');
	assert.deepEqual(submit.build({ form_uuid: 'f1', data: { answer: [{ key: 'name', value: 'Ada' }, { key: '', value: 'x' }] } }).body, { form_uuid: 'f1', data: { name: 'Ada' } });
	assert.deepEqual(submit.build({ form_uuid: 'f1', data: '{"name":"Ada"}' }).body.data, { name: 'Ada' });
	const create = op('form', 'create');
	assert.throws(() => create.build({ name: 'F', fields: '[]' }), /Fields must be a JSON array/);
	assert.throws(() => create.build({ name: 'F', fields: '[1' }), /must be a JSON array/);
	assert.deepEqual(create.build({ name: 'F', fields: '[{"key":"name","type":"text"}]' }).body, { name: 'F', fields: [{ key: 'name', name: 'name', type: 'text' }] });
	assert.deepEqual(op('form', 'duplicate').build({ form_uuid: 'f1', name: '' }).body, { uuid: 'f1' });
	const forms = { data: { forms: Array.from({ length: 12 }, (_, n) => ({ uuid: 'u' + n, name: 'Contact ' + n })).concat([{ uuid: 'z', name: 'Other' }]) } };
	assert.equal(op('form', 'search').shape(forms, { name: 'contact' }).length, 10);
	assert.deepEqual(op('form', 'search').shape(forms, { name: 'OTH' }), [{ uuid: 'z', name: 'Other' }]);
});

test('trigger events: request shapes and poll IDs', () => {
	assert.deepEqual(ev('newMailReceipt').request({ workspace_id: 4, status: '' }).qs, { workspace_id: 4, limit: 50 });
	assert.deepEqual(ev('importCompleted').items({ data: { jobs: [{ id: 'j1' }] } }, {}), [{ id: 'j1', _pollId: 'j1' }]);
	assert.equal(ev('newInvoice').request({ workspace_id: 4 }).body.sort, 'created_datetime');
	const upd = ev('updatedInvoice').items({ documents: [{ pofid: 'p', documents_id: 9, modified_datetime: '2026-12-01 10:00:00' }] }, {});
	assert.equal(upd[0]._pollId, '9@2026-12-01 10:00:00');
	const comp = ev('newComplianceDocument').items({ items: [{ contract_no: 'C-1', modules: [{ name: 'DMS' }, { name: 'Helpdesk' }] }] }, {});
	assert.equal(comp[0].module_names, 'DMS, Helpdesk');
	assert.equal(comp[0]._pollId, 'C-1');
	assert.deepEqual(ev('newTicket').request({ status: 'open' }).qs, { sort_field: 'created_at', sort_dir: 'desc', limit: 50, page: 1, status: 'open' });
	assert.equal(ev('updatedTicket').items({ data: [{ id: 1, updated_at: 't' }] }, {})[0]._pollId, '1@t');
	assert.equal(ev('contactChanged').request({}).path, '/relations/list_contacts');
	assert.equal(ev('companyChanged').request({}).path, '/relations/list_accounts');
	assert.deepEqual(ev('newOverdueInvoice').request({ days_overdue: 99999 }).qs, { limit: 100, period: 'all', days_overdue: 3650 });
	assert.equal(ev('newOverdueInvoice').items({ documents: [{ pofid: 'p', due_date: '2026-11-01' }] }, {})[0]._pollId, 'p@2026-11-01');
	assert.deepEqual(ev('newDocumentChange').request({ action: 'tag_add' }).qs, { limit: 100, offset: 0, action: 'tag_add' });
	assert.deepEqual(ev('newFormSubmission').items({ data: { submissions: [{ uuid: 's1' }] } }, { form_uuid: 'f1' }), [{ uuid: 's1', _pollId: 's1', form_uuid: 'f1' }]);
});

test('pickFresh: first poll seeds, then new items oldest first, limit, seen list capped', () => {
	const items = (ids) => ids.map((id) => ({ id, _pollId: String(id) }));
	const first = a.pickFresh(items([3, 2, 1]), undefined, 50);
	assert.deepEqual(first, { fresh: [], seen: ['3', '2', '1'] });
	const second = a.pickFresh(items([6, 5, 4, 3, 2]), first.seen, 2);
	assert.deepEqual(second.fresh.map((i) => i.id), [4, 5]);
	const third = a.pickFresh(items([6, 5, 4, 3, 2]), second.seen, 2);
	assert.deepEqual(third.fresh.map((i) => i.id), [6]);
	assert.deepEqual(a.pickFresh(items([6, 5, 4]), third.seen, 2).fresh, []);
	const many = Array.from({ length: 1200 }, (_, n) => String(n));
	assert.equal(a.pickFresh(items([9999]), many, 5).seen.length, a.SEEN_MAX);
	assert.notEqual(a.seenKey('newTicket', { status: 'open' }), a.seenKey('newTicket', { status: 'new' }));
	assert.equal(a.seenKey('newTicket', { status: '' }), 'seen_newTicket');
});

test('collectInput: top-level fields from parameters, optional fields from the collection', () => {
	const o = op('helpdesk', 'createTicket');
	const params = { subject: 'S', status: 'open', priority: 'low' };
	const input = a.collectInput(o.fields, (name, fb) => (name in params ? params[name] : fb), { description: 'D', endCustomerId: 7 });
	assert.deepEqual(input, { subject: 'S', status: 'open', priority: 'low', description: 'D', enduser_id: 7 });
});

test('node description: every operation resolves its fields, old resources unchanged', () => {
	const props = new PaperOfficeAi().description.properties;
	const resource = props.find((p) => p.name === 'resource');
	assert.deepEqual(resource.options.map((o) => o.name), [
		'Analytics', 'Appointment', 'Capture', 'Compliance', 'Contact (CRM)', 'Document', 'Document AI', 'Form', 'Helpdesk', 'Human Review', 'Invoice', 'Workspace',
	]);
	assert.equal(resource.default, 'document');
	for (const o of a.APP_OPERATIONS) {
		const values = NodeHelpers.getNodeParameters(props, { resource: o.resource, operation: o.value }, true, false, null);
		for (const f of o.fields.filter(a.isTopField)) {
			if (f.showIf) continue;
			assert.ok(a.paramName(f) in values, o.value + ' shows ' + a.paramName(f));
		}
		if (o.pdf) assert.equal(values.outputBinaryPropertyName, 'data');
		assert.equal('paidNotice' in values, false);
	}
	const old = NodeHelpers.getNodeParameters(props, { resource: 'document', operation: 'search' }, true, false, null);
	assert.deepEqual(Object.keys(old).sort(), ['limit', 'operation', 'paidNotice', 'query', 'resource', 'searchMode', 'workspaceId']);
	assert.equal(old.limit, 50);
});

test('trigger description: a workflow from 0.2 (no event) keeps workspace and limit', () => {
	const props = new PaperOfficeAiTrigger().description.properties;
	const old = NodeHelpers.getNodeParameters(props, { workspaceId: 5 }, true, false, null);
	assert.equal(old.event, 'newDocument');
	assert.equal(old.workspaceId, 5);
	assert.equal(old.limit, 50);
	const form = NodeHelpers.getNodeParameters(props, { event: 'newFormSubmission' }, true, false, null);
	assert.ok('formUuid' in form);
	assert.equal('workspaceId' in form, false);
	const inv = NodeHelpers.getNodeParameters(props, { event: 'newInvoice' }, true, false, null);
	assert.ok('workspaceId' in inv);
});

// ── Node wiring with fake contexts ──

function execCtx(params, reply, calls = []) {
	return {
		calls,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		continueOnFail: () => false,
		getNode: () => ({ name: 'P', type: 'paperOfficeAi', typeVersion: 1, parameters: {} }),
		helpers: {
			httpRequestWithAuthentication: async (_c, r) => { calls.push(r); return reply(r); },
			prepareBinaryData: async (buffer, fileName, mimeType) => ({ data: buffer.toString('base64'), fileName, mimeType }),
		},
	};
}

test('execute: helpdesk create ticket sends compact JSON and returns the ticket', async () => {
	const ctx = execCtx(
		{ resource: 'helpdesk', operation: 'createTicket', subject: 'Printer', status: 'new', priority: 'medium', additionalFields: { assignedUserId: 0 } },
		() => ({ statusCode: 200, body: { success: true, id: 41, uuid: 'u', number: 'T-41', _billing: {} }, headers: {} }),
	);
	const out = await new PaperOfficeAi().execute.call(ctx);
	assert.equal(ctx.calls.length, 1);
	assert.equal(ctx.calls[0].method, 'POST');
	assert.ok(ctx.calls[0].url.endsWith('/helpdesk/create_ticket'));
	assert.deepEqual(ctx.calls[0].body, { subject: 'Printer', status: 'new', priority: 'medium' });
	assert.deepEqual(out[0][0].json, { id: 41, uuid: 'u', number: 'T-41' });
});

test('execute: HTTP 200 with success:false is an error; builder errors name the problem', async () => {
	const ctx = execCtx({ resource: 'contact', operation: 'convertLead', leadId: 5 }, () => ({ statusCode: 200, body: { success: false, message: 'Sales Lite is off', code: 'SALES_LITE_DISABLED' }, headers: {} }));
	await assert.rejects(new PaperOfficeAi().execute.call(ctx), /Sales Lite is off \(error code: SALES_LITE_DISABLED\)/);
	const ctx2 = execCtx({ resource: 'contact', operation: 'createLead', lastName: '', additionalFields: {} }, () => assert.fail('no request'));
	await assert.rejects(new PaperOfficeAi().execute.call(ctx2), /Enter a first or last name/);
	assert.equal(ctx2.calls.length, 0);
});

test('execute: DPA returns the PDF as binary, a JSON answer becomes an error', async () => {
	const pdf = Buffer.from('%PDF-1.7 test');
	const params = { resource: 'compliance', operation: 'generateDpa', services: ['documents'], companyName: 'Example S.L.', locale: 'en_US', additionalFields: {}, outputBinaryPropertyName: 'data' };
	const ctx = execCtx(params, () => ({ statusCode: 200, body: pdf, headers: { 'content-disposition': 'attachment; filename="DPA_2026.pdf"' } }));
	const out = await new PaperOfficeAi().execute.call(ctx);
	assert.equal(ctx.calls[0].headers.Accept, 'application/pdf, application/json');
	assert.deepEqual(JSON.parse(ctx.calls[0].body.toString()), { company_name: 'Example S.L.', locale: 'en_US', services: ['documents'] });
	assert.deepEqual(out[0][0].json, { fileName: 'DPA_2026.pdf', fileSize: pdf.length });
	assert.equal(out[0][0].binary.data.mimeType, 'application/pdf');
	const ctx2 = execCtx(params, () => ({ statusCode: 200, body: Buffer.from('{"success":false,"message":"No service"}'), headers: {} }));
	await assert.rejects(new PaperOfficeAi().execute.call(ctx2), /No service/);
});

function pollCtx(params, reply, staticData = {}, mode = 'trigger', calls = []) {
	return {
		calls, staticData,
		getNodeParameter: (name, fallback) => (name in params ? params[name] : fallback),
		getWorkflowStaticData: () => staticData,
		getMode: () => mode,
		getNode: () => ({ name: 'T', type: 'paperOfficeAiTrigger', typeVersion: 1, parameters: {} }),
		helpers: { httpRequestWithAuthentication: async (_c, r) => { calls.push(r); return reply(r); } },
	};
}

test('poll: new ticket event seeds, then reports only new tickets oldest first', async () => {
	let tickets = [{ id: 2 }, { id: 1 }];
	const state = {};
	const params = { event: 'newTicket', limit: 50, filters: {} };
	const reply = () => ({ statusCode: 200, body: { success: true, data: tickets }, headers: {} });
	const t = new PaperOfficeAiTrigger();
	assert.equal(await t.poll.call(pollCtx(params, reply, state)), null);
	tickets = [{ id: 4, _billing: {} }, { id: 3 }, { id: 2 }, { id: 1 }];
	const out = await t.poll.call(pollCtx(params, reply, state));
	assert.deepEqual(out[0].map((r) => r.json), [{ id: 3 }, { id: 4 }]);
	assert.equal(await t.poll.call(pollCtx(params, reply, state)), null);
	const manual = await t.poll.call(pollCtx(params, reply, {}, 'manual'));
	assert.deepEqual(manual[0][0].json, { id: 4 });
});

test('poll: HTTP 429 is never resent within a poll (new events and New Document)', async () => {
	const reply = () => ({ statusCode: 429, body: { message: 'slow down' }, headers: { 'retry-after': '5' } });
	const calls = [];
	await assert.rejects(new PaperOfficeAiTrigger().poll.call(pollCtx({ event: 'newTicket', limit: 50, filters: {} }, reply, {}, 'trigger', calls)), /next poll tries again/);
	assert.equal(calls.length, 1);
	const calls2 = [];
	await assert.rejects(new PaperOfficeAiTrigger().poll.call(pollCtx({ workspaceId: 5, limit: 50 }, reply, {}, 'trigger', calls2)), /\[429\]/);
	assert.equal(calls2.length, 1);
});

test('form.create sends name per field (key → name, name wins) (0.3.1)', () => {
	const op = a.findOperation('form', 'create');
	const req = op.build({ name: 'P', fields: JSON.stringify([{ key: 'name', type: 'text', label: 'Name' }, { name: 'email', key: 'x', type: 'text', label: 'Email' }]) });
	assert.equal(req.path, '/workflow_forms/create');
	assert.deepEqual(req.body.fields.map((f) => f.name), ['name', 'email']);
	const help = op.fields.find((f) => f.key === 'fields').help;
	assert.match(help, /"name":"email"/);
	assert.doesNotMatch(help, /"key"/);
});

test('poll: New Document without event parameter behaves as in 0.2', async () => {
	let docs = [{ pofid: 'b', documents_id: 2 }, { pofid: 'a', documents_id: 1 }];
	const reply = () => ({ statusCode: 200, body: { documents: docs }, headers: {} });
	const state = {};
	const t = new PaperOfficeAiTrigger();
	const params = { workspaceId: 5, limit: 50 };
	assert.equal(await t.poll.call(pollCtx(params, reply, state)), null);
	assert.equal(state.lastId_5, 2);
	docs = [{ pofid: 'c', documents_id: 3 }, ...docs];
	const out = await t.poll.call(pollCtx(params, reply, state));
	assert.deepEqual(out[0].map((r) => r.json.pofid), ['c']);
	assert.equal(state.lastId_5, 3);
});

// ── Appointment (0.3.2) ──
const ap = require('../dist/nodes/PaperOfficeAi/appointments.js');
const BOOKING = {
	id: '6f1c2b3a-0000-4000-8000-000000000001', status: 'confirmed', meeting_type_id: 'mt_intro30', sequence: 0,
	start: '2026-12-15T10:00:00+01:00', invitee: { name: 'Ada', email: 'Ada@Example.com' }, created_at: '2026-12-14T09:12:00Z', manage_token: 'secret',
};

test('appointment: window, create body, change bodies, no manage_token (0.3.2)', () => {
	const w = ap.bookingWindow(Date.UTC(2026, 11, 15, 12, 0, 0));
	assert.deepEqual(w, { from: '2026-12-14T12:00:00Z', to: '2027-02-13T12:00:00Z' });
	const c = op('appointment', 'create').build({ meeting_type_id: 'mt_intro30', start: '2026-12-15T10:00:00+01:00', invitee_name: 'Ada', invitee_email: 'ada@example.com', invitee_phone: '', invitee_lang: 'de', notes: '', owner_user_id: '', client_request_id: 'run-1', timezone: '' });
	assert.equal(c.method, 'POST');
	assert.equal(c.path, '/calendar_ai/booking_create');
	assert.deepEqual(c.body, { meeting_type_id: 'mt_intro30', start: '2026-12-15T10:00:00+01:00', invitee: { name: 'Ada', email: 'ada@example.com', lang: 'de' }, client_request_id: 'run-1' });
	assert.equal(op('appointment', 'create').build({ meeting_type_id: 'm', start: 's', invitee_name: 'A', invitee_email: 'e', owner_user_id: 1001 }).body.owner_user_id, 1001);
	const created = op('appointment', 'create').shape({ status: 'ok', data: { booking: BOOKING, idempotent_replay: true } }, {});
	assert.equal(created[0].booking_id, BOOKING.id);
	assert.equal(created[0].idempotent_replay, true);
	assert.equal('manage_token' in created[0], false);
	assert.deepEqual(op('appointment', 'cancel').build({ booking_id: 'b1', timezone: 'Europe/Madrid' }).body, { id: 'b1', timezone: 'Europe/Madrid' });
	assert.equal(op('appointment', 'cancel').build({ booking_id: 'b1' }).path, '/calendar_ai/booking_cancel');
	assert.deepEqual(op('appointment', 'reschedule').build({ booking_id: 'b1', start: 'S' }).body, { id: 'b1', start: 'S' });
	assert.equal(op('appointment', 'confirm').build({ booking_id: 'b1' }).path, '/calendar_ai/booking_confirm');
	assert.deepEqual(op('appointment', 'update').build({ booking_id: 'b1', location: 'Room 2' }).body, { id: 'b1', location: 'Room 2' });
	assert.throws(() => op('appointment', 'update').build({ booking_id: 'b1' }), /location or new notes/);
	assert.deepEqual(op('appointment', 'cancel').shape({ data: { booking: { ...BOOKING, status: 'cancelled' }, changed: true } }, {})[0].changed, true);
	assert.deepEqual(op('appointment', 'cancel').shape({ data: {} }, {}), []);
	assert.deepEqual(op('appointment', 'get').build({ booking_id: 'b1' }).qs, { id: 'b1' });
	assert.equal(op('appointment', 'get').shape({ data: { booking: BOOKING } }, {})[0].booking_id, BOOKING.id);
});

test('appointment: get many filters by guest email and status, times and meeting types (0.3.2)', () => {
	const many = op('appointment', 'getMany');
	const req = many.build({ limit: 5, invitee_email: 'ada@example.com', meeting_type_id: '', status: '', timezone: '' });
	assert.equal(req.path, '/calendar_ai/bookings_list');
	assert.equal(req.qs.limit, 200);
	assert.ok(req.qs.from && req.qs.to, 'window set');
	assert.equal('status' in req.qs, false);
	const body = { data: { bookings: [BOOKING, { ...BOOKING, id: 'b2', status: 'cancelled', created_at: '2026-12-14T10:00:00Z' }, { ...BOOKING, id: 'b3', invitee: { email: 'bob@example.com' }, created_at: '2026-12-14T11:00:00Z' }] } };
	assert.deepEqual(many.shape(body, { invitee_email: 'ADA@example.com', status: '', limit: 5 }).map((b) => b.id), [BOOKING.id]);
	assert.deepEqual(many.shape(body, { invitee_email: '', status: '', limit: 5 }).map((b) => b.id), ['b3', BOOKING.id]);
	assert.deepEqual(many.shape(body, { invitee_email: '', status: 'cancelled', limit: 5 }).map((b) => b.id), ['b3', 'b2', BOOKING.id]);
	assert.equal(many.shape(body, { limit: 1 }).length, 1);
	const times = op('appointment', 'getAvailableTimes');
	assert.deepEqual(times.build({ meeting_type_id: 'mt', from: '', to: '', owner_user_id: '7', timezone: '' }).qs, { meeting_type_id: 'mt', owner_user_id: 7 });
	assert.deepEqual(times.shape({ data: { timezone: 'Europe/Madrid', slots: [{ start: 'S1', end: 'E1', owner_user_ids: [1] }, { start: '' }] } }, {}), [{ start: 'S1', end: 'E1', owner_user_ids: [1], timezone: 'Europe/Madrid' }]);
	assert.equal(op('appointment', 'getMeetingTypes').build({}).path, '/calendar_ai/meeting_types_list');
	assert.deepEqual(ap.meetingTypes({ data: { meeting_types: [{ id: 'mt1', name: 'Intro' }, { name: 'no id' }] } }).map((m) => m.id), ['mt1']);
	assert.deepEqual(ap.BOOKING_LANGS.map(([c]) => c).sort(), ['ar', 'bg', 'cs', 'da', 'de', 'en', 'es', 'fi', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'ru', 'sr', 'sv', 'tr', 'zh']);
});

test('appointment events: new, cancelled, rescheduled poll IDs (0.3.2)', () => {
	const list = [
		BOOKING,
		{ ...BOOKING, id: 'b2', status: 'cancelled', sequence: 1, cancelled_at: '2026-12-14T11:40:00Z', created_at: '2026-12-13T09:00:00Z' },
		{ ...BOOKING, id: 'b3', sequence: 2, created_at: '2026-12-14T12:00:00Z' },
		{ ...BOOKING, id: '' },
	];
	const body = { status: 'ok', data: { bookings: list } };
	assert.equal(ev('newBooking').request({ meeting_type_id: 'mt', status: '', timezone: '' }).qs.meeting_type_id, 'mt');
	assert.deepEqual(ev('newBooking').items(body, { status: '' }).map((b) => b._pollId), ['b3', BOOKING.id]);
	assert.deepEqual(ev('newBooking').items(body, { status: 'cancelled' }).map((b) => b._pollId), ['b3', BOOKING.id, 'b2']);
	assert.equal(ev('newBooking').items(body, {}).some((b) => 'manage_token' in b), false);
	assert.equal(ev('bookingCancelled').request({}).qs.status, 'cancelled');
	assert.deepEqual(ev('bookingCancelled').items(body, {}).map((b) => b._pollId), ['b2']);
	assert.equal('status' in ev('bookingRescheduled').request({}).qs, false);
	assert.deepEqual(ev('bookingRescheduled').items(body, {}).map((b) => b._pollId), ['b3@2']);
});
