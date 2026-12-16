/**
 * The apps added in 0.3.0: Capture, Invoice, Compliance, Helpdesk, Contact (CRM), Analytics and Form.
 * Ported from the PaperOffice AI app 1.6.0 for Zapier (field help texts, endpoints, request and result shapes).
 * Everything here is pure (no network calls), so request shapes and results can be unit tested offline.
 */
import type { IDataObject } from 'n8n-workflow';
import { arrayFrom, clampInt, clean, compact, objectFrom, rows, withoutBilling } from './shared';
import { APPOINTMENT_EVENTS, APPOINTMENT_OPERATIONS, APPOINTMENT_RESOURCE } from './appointments';

export type FieldKind =
	| 'string'
	| 'text'
	| 'number'
	| 'options'
	| 'dateTime'
	| 'json'
	| 'workspace'
	| 'form'
	| 'services'
	| 'answers'
	| 'meetingType';

export interface AppField {
	/** Key in the API request */
	key: string;
	/** n8n parameter name; camelCase of key when not set */
	param?: string;
	label: string;
	kind: FieldKind;
	/** Help text (from the Zapier app 1.6.0) */
	help: string;
	required?: boolean;
	/** Own field even when optional (otherwise it goes into the Additional Fields / Filters collection) */
	top?: boolean;
	default?: string | number;
	choices?: Array<[string, string]>;
	min?: number;
	max?: number;
	/** Extra display condition: n8n parameter name → values */
	showIf?: Record<string, string[]>;
}

export interface AppRequest {
	method: 'GET' | 'POST';
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
}

export interface AppOperation {
	resource: string;
	value: string;
	name: string;
	action: string;
	description: string;
	fields: AppField[];
	/** Collection name for optional fields */
	collection?: 'additionalFields' | 'updateFields';
	/** The answer is a PDF file; value = fallback file name */
	pdf?: string;
	build(input: IDataObject): AppRequest;
	shape(body: IDataObject, input: IDataObject): IDataObject[];
}

export interface TriggerEvent {
	value: string;
	name: string;
	description: string;
	fields: AppField[];
	request(input: IDataObject): AppRequest;
	items(body: IDataObject, input: IDataObject): IDataObject[];
}

export function paramName(field: AppField): string {
	return field.param || field.key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

/** Fields that get their own n8n property; all others go into the Additional Fields / Filters collection. */
export function isTopField(field: AppField): boolean {
	return !!field.required || !!field.top;
}

/**
 * Collects the input of an operation or trigger event, keyed by API key.
 * param(name, fallback) reads a top-level parameter; collection holds the optional fields.
 */
export function collectInput(
	fields: AppField[],
	param: (name: string, fallback: unknown) => unknown,
	collection: IDataObject = {},
): IDataObject {
	const input: IDataObject = {};
	for (const field of fields) {
		const name = paramName(field);
		const value = isTopField(field) ? param(name, field.default ?? '') : collection[name];
		if (value !== undefined) input[field.key] = value as IDataObject[keyof IDataObject];
	}
	return input;
}

// ── Help texts (from apps160/_def.js HELP of the Zapier app 1.6.0) ──
export const HELP: Record<string, string> = {
	account_id: 'The numeric company ID, for example from Find Contact or Company.',
	action: 'Only entries of this type. Leave empty for all.',
	activity_type: 'What kind of activity to log.',
	amount: 'The deal value as a number, for example 1200.50.',
	city: 'The city of the company.',
	close_date: 'When the deal is expected to close.',
	company: 'The company name.',
	company_address: 'Street and number of the company.',
	company_name: 'The legal name of the company the document is for.',
	contact_email: 'Email of the contact person.',
	contact_id: 'The numeric contact ID, for example from Find Contact or Company.',
	contact_person: 'Name of the contact person.',
	content: 'The message text.',
	country: 'The country of the company.',
	date_end: 'When the activity ends.',
	date_start: 'When the activity starts.',
	days_overdue: 'Only invoices overdue by at least this many days. 0 includes all overdue invoices.',
	description: 'A longer description.',
	dsb_email: 'Email of the data protection officer.',
	dsb_name: 'Name of the data protection officer.',
	email: 'The email address.',
	end_date: 'Last day to include, for example 2026-11-30.',
	entity_id: 'The numeric ID of the linked record.',
	entity_type: 'The kind of record to link or search.',
	first_name: 'The first name.',
	id: 'The numeric ID of the record to change.',
	jobId: 'The import job ID returned when the import was created.',
	last_name: 'The last name.',
	lead_source: 'Where the lead came from, for example website or trade fair.',
	limit: 'Maximum number of results.',
	locale: 'Language of the document.',
	location: 'Where the activity takes place.',
	name: 'The name.',
	period: 'The time range of the figures.',
	phone: 'Phone number in international format, for example +34 600 000 000.',
	postal_code: 'The postal code of the company.',
	priority: 'low, medium, high or urgent.',
	query: 'The text to search for.',
	report: 'Which figures to return.',
	status: 'The status.',
	subject: 'A short summary of the request.',
	submit_button_text: 'Text of the submit button. Empty uses the default.',
	success_message: 'Shown after a successful submission. Empty uses the default.',
	title: 'The job title.',
	website: 'The website address, for example https://example.com.',
	workflow_name: 'Only entries of this workflow. Leave empty for all.',
};

const UPDATE_HELP = 'The new value. Leave empty to keep the current one.';
const SALES_LITE = ' (requires Sales Lite in the CRM settings)';
const WS_REQUIRED_HELP = 'The workspace.';
const WS_OPTIONAL_HELP = 'The workspace to search. Leave empty to search every workspace the API key can access.';
const WS_ANALYTICS_HELP = 'Leave empty for all workspaces. Sub-users must choose a workspace.';
const FORM_HELP = 'The UUID of the form. To look it up, use Form → Find Form (that step uses PaperOffice AI credits).';

// ── Small pure helpers ──

/** Positive whole number, otherwise undefined (n8n number fields send 0 when left empty). */
export function idOf(value: unknown): number | undefined {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** Plain output row: without poll ID and billing data. */
export function plain(item: IDataObject): IDataObject {
	const out = withoutBilling(item);
	delete out._pollId;
	return out;
}

function list(value: unknown): IDataObject[] {
	return (Array.isArray(value) ? value : []).filter(
		(v): v is IDataObject => !!v && typeof v === 'object' && !Array.isArray(v),
	);
}

function dataOf(body: IDataObject): IDataObject {
	return body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? (body.data as IDataObject) : {};
}

function pick(input: IDataObject, keys: string[]): IDataObject {
	const out: IDataObject = {};
	for (const key of keys) if (clean(input[key])) out[key] = clean(input[key]);
	return out;
}

/** Answers of the Submit Form operation: key/value pairs, an object, or JSON text of an object. */
export function answersFrom(value: unknown): IDataObject {
	if (value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as IDataObject).answer)) {
		const out: IDataObject = {};
		for (const pair of list((value as IDataObject).answer)) {
			const key = clean(pair.key);
			if (key) out[key] = pair.value === undefined || pair.value === null ? '' : (pair.value as string);
		}
		return out;
	}
	return objectFrom(value, 'Answers');
}

/** Documents of a documents-list answer that are invoices (no folder rows). */
export function invoiceDocs(body: IDataObject): IDataObject[] {
	return list(body.documents).filter((d) => d.pofid && !d._is_folder_row && d.documents_id);
}

export function invoiceListBody(extra: IDataObject): IDataObject {
	return compact({ document_type: 'invoice', flatten_folders: 1, page: 1, ...extra });
}

// ── Choices ──

const RECEIPT_STATUS: Array<[string, string]> = [
	['ok', 'Processed'],
	['processing', 'Processing'],
	['failed', 'Failed'],
	['rejected', 'Rejected'],
	['quarantaene', 'Quarantined'],
	['freigegeben', 'Released'],
	['verworfen', 'Discarded'],
];
export const LOCALES: Array<[string, string]> = [
	['en_US', 'English'],
	['de_DE', 'German'],
	['fr_FR', 'French'],
	['es_ES', 'Spanish'],
	['it_IT', 'Italian'],
	['nl_NL', 'Dutch'],
	['pt_BR', 'Portuguese (Brazil)'],
	['pl_PL', 'Polish'],
	['ro_RO', 'Romanian'],
	['sv_SE', 'Swedish'],
	['da_DK', 'Danish'],
	['fi_FI', 'Finnish'],
	['cs_CZ', 'Czech'],
	['sr_RS', 'Serbian'],
	['bg_BG', 'Bulgarian'],
	['tr_TR', 'Turkish'],
	['ru_RU', 'Russian'],
	['ja_JP', 'Japanese'],
	['zh_CN', 'Chinese (Simplified)'],
	['ko_KR', 'Korean'],
	['ar_SA', 'Arabic'],
];
const TICKET_STATUS: Array<[string, string]> = [
	['new', 'New'],
	['open', 'Open'],
	['in_progress', 'In Progress'],
	['pending', 'Pending'],
	['resolved', 'Resolved'],
	['review_required', 'Review Required'],
];
const TICKET_PRIORITY: Array<[string, string]> = [
	['low', 'Low'],
	['medium', 'Medium'],
	['high', 'High'],
	['urgent', 'Urgent'],
];
const ACTIVITY_TYPE: Array<[string, string]> = [
	['call', 'Call'],
	['meeting', 'Meeting'],
	['task', 'Task'],
	['email', 'Email'],
	['note', 'Note'],
];
const ACTIVITY_STATUS: Array<[string, string]> = [
	['planned', 'Planned'],
	['in_progress', 'In Progress'],
	['completed', 'Completed'],
	['held', 'Held'],
	['not_held', 'Not Held'],
	['cancelled', 'Cancelled'],
	['deferred', 'Deferred'],
];
const RELATED: Array<[string, string]> = [
	['contact', 'Contact'],
	['account', 'Company'],
	['lead', 'Lead'],
	['opportunity', 'Deal'],
];
const PERIOD: Array<[string, string]> = [
	['7d', 'Last 7 Days'],
	['30d', 'Last 30 Days'],
	['90d', 'Last 90 Days'],
	['365d', 'Last 365 Days'],
	['all', 'All Time'],
];
const REPORTS: Record<string, string> = { overview: 'overview', financial_summary: 'financial-summary', trends: 'trends' };

// ── Field lists ──

const CONTACT_FIELDS: Array<[string, string]> = [
	['first_name', 'First Name'],
	['last_name', 'Last Name'],
	['email', 'Email'],
	['phone', 'Phone'],
	['mobile', 'Mobile'],
	['job_title', 'Job Title'],
	['department', 'Department'],
	['salutation', 'Salutation'],
	['address_line1', 'Address Line 1'],
	['address_line2', 'Address Line 2'],
	['address_postal_code', 'Postal Code'],
	['address_locality', 'City'],
	['address_region', 'Region'],
	['address_country_code', 'Country Code'],
	['reference_nr', 'Reference Number'],
	['external_id', 'External ID'],
	['cost_center', 'Cost Center'],
	['tags', 'Tags'],
	['description', 'Description'],
];
const ACCOUNT_FIELDS: Array<[string, string]> = [
	['name', 'Company Name'],
	['account_type', 'Type'],
	['industry', 'Industry'],
	['website', 'Website'],
	['phone', 'Phone'],
	['email', 'Email'],
	['street', 'Street'],
	['address_line2', 'Address Line 2'],
	['postal_code', 'Postal Code'],
	['city', 'City'],
	['address_region', 'Region'],
	['country', 'Country'],
	['vat_id', 'VAT ID'],
	['tax_number', 'Tax Number'],
	['reference_nr', 'Reference Number'],
	['external_id', 'External ID'],
	['cost_center', 'Cost Center'],
	['tags', 'Tags'],
	['description', 'Description'],
];

function updateFields(listOf: Array<[string, string]>): AppField[] {
	return listOf.map(([key, label]) => ({ key, label, kind: key === 'description' ? 'text' : 'string', help: UPDATE_HELP }));
}

const PACKAGE_FIELDS: AppField[] = [
	{
		key: 'services',
		label: 'Service Names or IDs',
		kind: 'services',
		required: true,
		help: 'The PaperOffice AI services covered by the document. At least one.',
	},
	{ key: 'company_name', label: 'Company Name', kind: 'string', required: true, help: HELP.company_name },
	{ key: 'locale', label: 'Language', kind: 'options', top: true, default: 'en_US', choices: LOCALES, help: HELP.locale },
	{ key: 'company_address', label: 'Street Address', kind: 'string', help: HELP.company_address },
	{ key: 'postal_code', label: 'Postal Code', kind: 'string', help: HELP.postal_code },
	{ key: 'city', label: 'City', kind: 'string', help: HELP.city },
	{ key: 'country', label: 'Country', kind: 'string', help: HELP.country },
	{ key: 'contact_person', label: 'Contact Person', kind: 'string', help: HELP.contact_person },
	{ key: 'contact_email', label: 'Contact Email', kind: 'string', help: HELP.contact_email },
	{ key: 'dsb_name', label: 'Data Protection Officer', kind: 'string', help: HELP.dsb_name },
	{ key: 'dsb_email', label: 'Data Protection Officer Email', kind: 'string', help: HELP.dsb_email },
];

/** Body of the DPA and TOM requests. Throws when no service is chosen. */
export function packageBody(input: IDataObject): IDataObject {
	const body: IDataObject = {};
	for (const f of PACKAGE_FIELDS) if (f.key !== 'services') body[f.key] = clean(input[f.key]);
	const raw = input.services;
	body.services = (Array.isArray(raw) ? raw : String(raw || '').split(','))
		.map((s) => String(s).trim())
		.filter(Boolean);
	if (!(body.services as string[]).length) throw new Error('Choose at least one service.');
	return compact(body);
}

const ticketIdField: AppField = {
	key: 'ticket_id',
	label: 'Ticket ID',
	kind: 'number',
	required: true,
	help: 'The numeric ticket ID, for example from New Ticket or Find Ticket.',
};
const limitField = (def: number, max: number, help: string = HELP.limit): AppField => ({
	key: 'limit',
	label: 'Limit',
	kind: 'number',
	top: true,
	default: def,
	min: 1,
	max,
	help,
});
const formField: AppField = { key: 'form_uuid', label: 'Form ID', kind: 'form', required: true, help: FORM_HELP };

function ticketId(input: IDataObject): number | undefined {
	return idOf(input.ticket_id);
}

// ── Operations (27) ──

export const APP_OPERATIONS: AppOperation[] = [
	// Capture (1)
	{
		resource: 'capture',
		value: 'getImportStatus',
		name: 'Get Import Status',
		action: 'Get the status of an import',
		description:
			'Finds the current status of an import job, with the number of files found, imported and failed (Starter plan or higher)',
		fields: [{ key: 'job_id', param: 'jobId', label: 'Import Job ID', kind: 'string', required: true, help: HELP.jobId }],
		build: (i) => ({ method: 'GET', path: '/import/import-status', qs: compact({ job_id: clean(i.job_id) }) }),
		shape: (body) => {
			const d = dataOf(body);
			return d.job_id || d.id ? [plain(d)] : [];
		},
	},
	// Invoice (1)
	{
		resource: 'invoice',
		value: 'search',
		name: 'Search',
		action: 'Search invoices',
		description: 'Finds invoices by text, for example an invoice number or supplier name',
		fields: [
			{
				key: 'search',
				param: 'query',
				label: 'Search Text',
				kind: 'string',
				required: true,
				help: 'For example an invoice number, supplier name or amount.',
			},
			limitField(10, 100, 'Maximum number of invoices (1-100).'),
			{ key: 'workspace_id', label: 'Workspace Name or ID', kind: 'workspace', help: WS_OPTIONAL_HELP },
		],
		build: (i) => {
			const extra: IDataObject = {
				search: clean(i.search),
				limit: clampInt(i.limit, 10, 1, 100),
				sort: 'created_datetime',
				order: 'DESC',
			};
			if (idOf(i.workspace_id)) extra.workspace_id = idOf(i.workspace_id);
			else extra.overview_mode = 'all_workspaces';
			return { method: 'POST', path: '/documents/documents-list', body: invoiceListBody(extra) };
		},
		shape: (body) => invoiceDocs(body).map(plain),
	},
	// Compliance (4)
	{
		resource: 'compliance',
		value: 'generateDpa',
		name: 'Generate Data Processing Agreement',
		action: 'Generate a data processing agreement',
		description: 'Creates a data processing agreement (DPA) as a PDF for the chosen services',
		fields: PACKAGE_FIELDS,
		pdf: 'PaperOffice_DPA',
		build: (i) => ({ method: 'POST', path: '/compliance/dpa/generate', body: packageBody(i) }),
		shape: () => [],
	},
	{
		resource: 'compliance',
		value: 'generateTom',
		name: 'Generate TOM Document',
		action: 'Generate a TOM document',
		description: 'Creates the technical and organisational measures (TOM) as a PDF for the chosen services',
		fields: PACKAGE_FIELDS,
		pdf: 'PaperOffice_TOM',
		build: (i) => ({ method: 'POST', path: '/compliance/tom/generate', body: packageBody(i) }),
		shape: () => [],
	},
	{
		resource: 'compliance',
		value: 'exportAuditLog',
		name: 'Export Workflow Audit Log',
		action: 'Export the workflow audit log',
		description: 'Returns the workflow task history (who changed which task and when) for a period',
		fields: [
			limitField(500, 5000, 'Maximum number of records (1-5000).'),
			{ key: 'start_date', label: 'From Date', kind: 'string', help: 'For example 2026-11-01.' },
			{ key: 'end_date', label: 'To Date', kind: 'string', help: HELP.end_date },
			{ key: 'action', label: 'Action', kind: 'string', help: HELP.action },
			{ key: 'workflow_name', label: 'Workflow Name', kind: 'string', help: HELP.workflow_name },
		],
		build: (i) => {
			const filters: IDataObject = {};
			for (const k of ['action', 'workflow_name']) if (clean(i[k])) filters[k] = clean(i[k]);
			return {
				method: 'POST',
				path: '/compliance/audit_log',
				body: compact({
					format: 'json',
					start_date: clean(i.start_date),
					end_date: clean(i.end_date),
					filters,
					limit: clampInt(i.limit, 500, 1, 5000),
				}),
			};
		},
		shape: (body) => {
			const exp = (body.export && typeof body.export === 'object' ? body.export : {}) as IDataObject;
			return [{ generated_at: exp.generated_at ?? null, total_records: exp.total_records ?? null, records: list(exp.data) }];
		},
	},
	{
		resource: 'compliance',
		value: 'searchCertificates',
		name: 'Find Certificates',
		action: 'Find compliance certificates',
		description: 'Finds compliance certificates, optionally for one document',
		fields: [
			limitField(10, 100),
			{ key: 'pofid', label: 'Document ID (Pofid)', kind: 'string', help: 'Leave empty to list the newest certificates.' },
		],
		build: (i) => ({
			method: 'GET',
			path: '/compliance/list_certificates',
			qs: compact({ pofid: clean(i.pofid), limit: clampInt(i.limit, 10, 1, 100) }),
		}),
		shape: (body) => rows(body.certificates, 'cert_id').map(plain),
	},
	// Helpdesk (9)
	{
		resource: 'helpdesk',
		value: 'createTicket',
		name: 'Create Ticket',
		action: 'Create a ticket',
		description: 'Creates a helpdesk ticket',
		fields: [
			{ key: 'subject', label: 'Subject', kind: 'string', required: true, help: HELP.subject },
			{ key: 'status', label: 'Status', kind: 'options', top: true, default: 'new', choices: TICKET_STATUS, help: HELP.status },
			{ key: 'priority', label: 'Priority', kind: 'options', top: true, default: 'medium', choices: TICKET_PRIORITY, help: HELP.priority },
			{ key: 'description', label: 'Description', kind: 'text', help: HELP.description },
			{
				key: 'enduser_id',
				param: 'endCustomerId',
				label: 'End Customer ID',
				kind: 'number',
				help: 'For example from Create End Customer or Find End Customer.',
			},
			{ key: 'assigned_user_id', label: 'Assignee User ID', kind: 'number', help: 'Must be a member of the helpdesk team.' },
		],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/create_ticket',
			body: compact({
				subject: clean(i.subject),
				description: clean(i.description),
				status: clean(i.status),
				priority: clean(i.priority),
				enduser_id: idOf(i.enduser_id),
				assigned_user_id: idOf(i.assigned_user_id),
			}),
		}),
		shape: (body) => [{ id: body.id ?? null, uuid: body.uuid ?? null, number: body.number ?? null }],
	},
	{
		resource: 'helpdesk',
		value: 'sendReply',
		name: 'Send Reply',
		action: 'Send a reply to a ticket',
		description: 'Sends a reply to the end customer of a ticket',
		fields: [ticketIdField, { key: 'content', label: 'Message', kind: 'text', required: true, help: HELP.content }],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/send_reply',
			body: compact({ ticket_id: ticketId(i), content: clean(i.content) }),
		}),
		shape: (body, i) => [{ ticket_id: ticketId(i) ?? null, ...withoutBilling(body) }],
	},
	{
		resource: 'helpdesk',
		value: 'addNote',
		name: 'Add Internal Note',
		action: 'Add an internal note to a ticket',
		description: 'Adds an internal note to a ticket that the end customer does not see',
		fields: [ticketIdField, { key: 'content', label: 'Note', kind: 'text', required: true, help: HELP.content }],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/add_note',
			body: compact({ ticket_id: ticketId(i), content: clean(i.content) }),
		}),
		shape: (body, i) => [{ ticket_id: ticketId(i) ?? null, id: body.id ?? null, uuid: body.uuid ?? null }],
	},
	{
		resource: 'helpdesk',
		value: 'updateStatus',
		name: 'Update Ticket Status',
		action: 'Update the status of a ticket',
		description: 'Sets the status of a ticket',
		fields: [
			ticketIdField,
			{ key: 'status', label: 'Status', kind: 'options', required: true, default: 'open', choices: TICKET_STATUS, help: HELP.status },
		],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/update_status',
			body: compact({ ticket_id: ticketId(i), status: clean(i.status) }),
		}),
		shape: (_body, i) => [{ ticket_id: ticketId(i) ?? null, status: clean(i.status) }],
	},
	{
		resource: 'helpdesk',
		value: 'updatePriority',
		name: 'Update Ticket Priority',
		action: 'Update the priority of a ticket',
		description: 'Sets the priority of a ticket',
		fields: [
			ticketIdField,
			{
				key: 'priority',
				label: 'Priority',
				kind: 'options',
				required: true,
				default: 'medium',
				choices: TICKET_PRIORITY,
				help: HELP.priority,
			},
		],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/update_priority',
			body: compact({ ticket_id: ticketId(i), priority: clean(i.priority) }),
		}),
		shape: (body, i) => [{ ticket_id: ticketId(i) ?? null, priority: clean(body.priority) || clean(i.priority) }],
	},
	{
		resource: 'helpdesk',
		value: 'assignTicket',
		name: 'Assign Ticket',
		action: 'Assign a ticket',
		description: 'Assigns a ticket to a team member, or removes the assignee when the field is empty',
		fields: [
			ticketIdField,
			{
				key: 'assigned_user_id',
				label: 'Assignee User ID',
				kind: 'number',
				top: true,
				default: 0,
				help: 'Must be a member of the helpdesk team. Leave empty to unassign.',
			},
		],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/assign_ticket',
			// empty = unassign: the field is left out (compact) and the API sets null
			body: compact({ ticket_id: ticketId(i), assigned_user_id: idOf(i.assigned_user_id) ?? null }),
		}),
		shape: (body, i) => [
			{
				ticket_id: ticketId(i) ?? null,
				assigned_user_id: body.assigned_user_id === undefined ? (idOf(i.assigned_user_id) ?? null) : body.assigned_user_id,
			},
		],
	},
	{
		resource: 'helpdesk',
		value: 'createEndCustomer',
		name: 'Create End Customer',
		action: 'Create an end customer',
		description: 'Creates a helpdesk end customer and the matching contact',
		fields: [
			{ key: 'email', label: 'Email', kind: 'string', required: true, help: HELP.email },
			{ key: 'name', label: 'Name', kind: 'string', required: true, help: HELP.name },
			{ key: 'phone', label: 'Phone', kind: 'string', help: 'International format, for example +34 600 000 000.' },
			{ key: 'company', label: 'Company', kind: 'string', help: HELP.company },
			{ key: 'language', label: 'Language', kind: 'string', help: 'Two-letter code, for example en, es or de.' },
		],
		build: (i) => ({
			method: 'POST',
			path: '/helpdesk/create_enduser',
			body: compact(pick(i, ['email', 'name', 'phone', 'company', 'language'])),
		}),
		shape: (body) => [
			{ id: body.id ?? null, uuid: body.uuid ?? null, email: body.email ?? null, crm_contact_id: body.crm_contact_id ?? null },
		],
	},
	{
		resource: 'helpdesk',
		value: 'searchTickets',
		name: 'Find Tickets',
		action: 'Find tickets',
		description: 'Finds helpdesk tickets by text, number or subject',
		fields: [
			{ key: 'q', param: 'query', label: 'Search Text', kind: 'string', required: true, help: HELP.query },
			limitField(10, 100),
			{ key: 'status', label: 'Status', kind: 'options', default: 'new', choices: TICKET_STATUS, help: HELP.status },
		],
		build: (i) => ({
			method: 'GET',
			path: '/helpdesk/search',
			qs: compact({ q: clean(i.q), status: clean(i.status), limit: clampInt(i.limit, 10, 1, 100) }),
		}),
		shape: (body) => rows(Array.isArray(body.data) ? body.data : body.tickets, 'id').map(plain),
	},
	{
		resource: 'helpdesk',
		value: 'searchEndCustomers',
		name: 'Find End Customers',
		action: 'Find end customers',
		description: 'Finds helpdesk end customers by name, email or company',
		fields: [
			{ key: 'search', param: 'query', label: 'Name, Email or Company', kind: 'string', required: true, help: HELP.query },
			limitField(10, 100),
		],
		build: (i) => ({
			method: 'GET',
			path: '/helpdesk/list_endusers',
			qs: compact({ search: clean(i.search), limit: clampInt(i.limit, 10, 1, 100), page: 1 }),
		}),
		shape: (body) => rows(body.data, 'id').map(plain),
	},
	// Contact / CRM (7)
	{
		resource: 'contact',
		value: 'updateContact',
		name: 'Update Contact',
		action: 'Update a contact',
		description: 'Updates fields of an existing contact and leaves empty fields unchanged',
		collection: 'updateFields',
		fields: [
			{ key: 'id', param: 'contactId', label: 'Contact ID', kind: 'number', required: true, help: HELP.id },
			{ key: 'account_id', param: 'companyId', label: 'Company ID', kind: 'number', help: HELP.account_id },
			...updateFields(CONTACT_FIELDS),
		],
		build: (i) => {
			const body: IDataObject = { id: idOf(i.id), ...pick(i, CONTACT_FIELDS.map(([k]) => k)) };
			if (idOf(i.account_id)) body.account_id = idOf(i.account_id);
			return { method: 'POST', path: '/relations/update_contact', body: compact(body) };
		},
		shape: (body, i) => [{ id: dataOf(body).id ?? idOf(i.id) ?? null }],
	},
	{
		resource: 'contact',
		value: 'updateCompany',
		name: 'Update Company',
		action: 'Update a company',
		description: 'Updates fields of an existing company and leaves empty fields unchanged',
		collection: 'updateFields',
		fields: [
			{ key: 'id', param: 'companyId', label: 'Company ID', kind: 'number', required: true, help: HELP.id },
			...updateFields(ACCOUNT_FIELDS),
		],
		build: (i) => ({
			method: 'POST',
			path: '/relations/update_account',
			body: compact({ id: idOf(i.id), ...pick(i, ACCOUNT_FIELDS.map(([k]) => k)) }),
		}),
		shape: (body, i) => [{ id: dataOf(body).id ?? idOf(i.id) ?? null }],
	},
	{
		resource: 'contact',
		value: 'createActivity',
		name: 'Create Activity',
		action: 'Create an activity',
		description: 'Logs a call, meeting, task, email or note, optionally linked to a contact or company',
		fields: [
			{
				key: 'activity_type',
				label: 'Type',
				kind: 'options',
				required: true,
				default: 'note',
				choices: ACTIVITY_TYPE,
				help: HELP.activity_type,
			},
			{ key: 'name', label: 'Subject', kind: 'string', required: true, help: HELP.name },
			{ key: 'description', label: 'Description', kind: 'text', help: HELP.description },
			{ key: 'status', label: 'Status', kind: 'options', default: 'planned', choices: ACTIVITY_STATUS, help: HELP.status },
			{ key: 'date_start', label: 'Start', kind: 'dateTime', help: HELP.date_start },
			{ key: 'date_end', label: 'End', kind: 'dateTime', help: HELP.date_end },
			{ key: 'location', label: 'Location', kind: 'string', help: HELP.location },
			{ key: 'entity_type', label: 'Linked To', kind: 'options', default: 'contact', choices: RELATED, help: HELP.entity_type },
			{ key: 'entity_id', label: 'Linked Record ID', kind: 'number', help: HELP.entity_id },
		],
		build: (i) => {
			const body: IDataObject = {
				activity_type: clean(i.activity_type) || 'note',
				name: clean(i.name),
				description: clean(i.description),
				status: clean(i.status),
				date_start: clean(i.date_start),
				date_end: clean(i.date_end),
				location: clean(i.location),
			};
			if (clean(i.entity_type) && idOf(i.entity_id)) {
				body.entity_type = clean(i.entity_type);
				body.entity_id = idOf(i.entity_id);
			}
			return { method: 'POST', path: '/relations/create_activity', body: compact(body) };
		},
		shape: (body) => [{ id: dataOf(body).id ?? null }],
	},
	{
		resource: 'contact',
		value: 'createLead',
		name: 'Create Lead',
		action: 'Create a lead',
		description: 'Creates a sales lead' + SALES_LITE,
		fields: [
			{ key: 'last_name', label: 'Last Name', kind: 'string', required: true, help: HELP.last_name },
			{ key: 'first_name', label: 'First Name', kind: 'string', help: HELP.first_name },
			{ key: 'email', label: 'Email', kind: 'string', help: HELP.email },
			{ key: 'phone', label: 'Phone', kind: 'string', help: HELP.phone },
			{ key: 'company', label: 'Company', kind: 'string', help: HELP.company },
			{ key: 'title', label: 'Job Title', kind: 'string', help: HELP.title },
			{ key: 'website', label: 'Website', kind: 'string', help: HELP.website },
			{ key: 'lead_source', label: 'Source', kind: 'string', help: HELP.lead_source },
			{ key: 'description', label: 'Notes', kind: 'text', help: HELP.description },
		],
		build: (i) => {
			const body = pick(i, ['first_name', 'last_name', 'email', 'phone', 'company', 'title', 'website', 'lead_source', 'description']);
			if (!body.first_name && !body.last_name) throw new Error('Enter a first or last name.');
			return { method: 'POST', path: '/relations/create_lead', body };
		},
		shape: (body) => [{ id: dataOf(body).id ?? null }],
	},
	{
		resource: 'contact',
		value: 'convertLead',
		name: 'Convert Lead',
		action: 'Convert a lead',
		description: 'Converts a lead into a company, a contact and a deal' + SALES_LITE,
		fields: [{ key: 'id', param: 'leadId', label: 'Lead ID', kind: 'number', required: true, help: HELP.id }],
		build: (i) => ({ method: 'POST', path: '/relations/convert_lead', body: compact({ id: idOf(i.id) }) }),
		shape: (body) => [withoutBilling(dataOf(body))],
	},
	{
		resource: 'contact',
		value: 'createDeal',
		name: 'Create Deal',
		action: 'Create a deal',
		description: 'Creates a deal' + SALES_LITE,
		fields: [
			{ key: 'name', label: 'Deal Name', kind: 'string', required: true, help: HELP.name },
			{ key: 'account_id', param: 'companyId', label: 'Company ID', kind: 'number', help: HELP.account_id },
			{ key: 'contact_id', label: 'Contact ID', kind: 'number', help: HELP.contact_id },
			{ key: 'amount', label: 'Amount', kind: 'number', help: HELP.amount },
			{ key: 'stage', label: 'Stage', kind: 'string', help: 'For example qualification. Empty uses the first stage.' },
			{ key: 'close_date', label: 'Expected Close Date', kind: 'dateTime', help: HELP.close_date },
			{ key: 'description', label: 'Description', kind: 'text', help: HELP.description },
		],
		build: (i) => ({
			method: 'POST',
			path: '/relations/create_opportunity',
			body: compact({
				name: clean(i.name),
				account_id: idOf(i.account_id),
				contact_id: idOf(i.contact_id),
				amount: i.amount === undefined || i.amount === '' ? undefined : Number(i.amount),
				stage: clean(i.stage),
				close_date: clean(i.close_date),
				description: clean(i.description),
			}),
		}),
		shape: (body) => [{ id: dataOf(body).id ?? null }],
	},
	{
		resource: 'contact',
		value: 'search',
		name: 'Find Contact or Company',
		action: 'Find contacts or companies',
		description: 'Finds contacts and companies by name or email',
		fields: [
			{ key: 'query', label: 'Name or Email', kind: 'string', required: true, help: HELP.query },
			{
				key: 'entity_type',
				label: 'Type',
				kind: 'options',
				top: true,
				default: 'all',
				choices: [
					['all', 'All'],
					['contact', 'Contact'],
					['account', 'Company'],
				],
				help: HELP.entity_type,
			},
			limitField(10, 100),
		],
		build: (i) => ({
			method: 'GET',
			path: '/relations/search',
			qs: compact({ query: clean(i.query), entity_type: clean(i.entity_type) || 'all', limit: clampInt(i.limit, 10, 1, 100) }),
		}),
		shape: (body) => rows(Array.isArray(body.data) ? body.data : body.results, 'id').map(plain),
	},
	// Analytics (1)
	{
		resource: 'analytics',
		value: 'getReport',
		name: 'Get Report',
		action: 'Get a report',
		description: 'Returns document key figures: overview, financial summary or trends for a period',
		fields: [
			{
				key: 'report',
				label: 'Report',
				kind: 'options',
				required: true,
				default: 'overview',
				choices: [
					['overview', 'Overview'],
					['financial_summary', 'Financial Summary'],
					['trends', 'Trends'],
				],
				help: HELP.report,
			},
			{ key: 'period', label: 'Period', kind: 'options', top: true, default: '30d', choices: PERIOD, help: HELP.period },
			{
				key: 'group_by',
				label: 'Group Trends By',
				kind: 'options',
				top: true,
				default: 'day',
				choices: [
					['day', 'Day'],
					['week', 'Week'],
					['month', 'Month'],
				],
				help: 'Only for the Trends report.',
				showIf: { report: ['trends'] },
			},
			{ key: 'workspace_id', label: 'Workspace Name or ID', kind: 'workspace', help: WS_ANALYTICS_HELP },
		],
		build: (i) => {
			const path = REPORTS[clean(i.report)] || 'overview';
			return {
				method: 'GET',
				path: '/analytics/' + path,
				qs: compact({
					period: clean(i.period) || '30d',
					workspace_id: idOf(i.workspace_id),
					group_by: path === 'trends' ? clean(i.group_by) || 'day' : undefined,
				}),
			};
		},
		shape: (body, i) => {
			const out = withoutBilling(body);
			delete out.metric_definitions;
			delete out._cache;
			return [{ report: clean(i.report) || 'overview', ...out }];
		},
	},
	// Form (4)
	{
		resource: 'form',
		value: 'submit',
		name: 'Submit',
		action: 'Submit a form',
		description: 'Submits answers to an active form, as if someone filled it in',
		fields: [
			formField,
			{
				key: 'data',
				param: 'answers',
				label: 'Answers',
				kind: 'answers',
				required: true,
				help: 'One line per form field: the field key on the left, the answer on the right.',
			},
		],
		build: (i) => ({
			method: 'POST',
			path: '/workflow_forms/submit',
			body: { form_uuid: clean(i.form_uuid), data: answersFrom(i.data) },
		}),
		shape: (body) => [withoutBilling((body.submission as IDataObject) || {})],
	},
	{
		resource: 'form',
		value: 'create',
		name: 'Create',
		action: 'Create a form',
		description: 'Creates a form from a list of fields',
		fields: [
			{ key: 'name', label: 'Name', kind: 'string', required: true, help: HELP.name },
			{
				key: 'fields',
				label: 'Fields (JSON)',
				kind: 'json',
				required: true,
				help: 'A JSON array of fields, for example [{"name":"email","type":"text","label":"Email","required":true}]. Each field needs name (the answer key), type (for example text, textarea, number, date, select, checkbox) and label.',
			},
			{ key: 'description', label: 'Description', kind: 'text', help: HELP.description },
			{ key: 'submit_button_text', label: 'Submit Button Text', kind: 'string', help: HELP.submit_button_text },
			{ key: 'success_message', label: 'Success Message', kind: 'string', help: HELP.success_message },
		],
		build: (i) => {
			const fields = formFields(arrayFrom(i.fields, 'Fields'));
			if (!fields.length || !fields[0] || typeof fields[0] !== 'object') {
				throw new Error('Fields must be a JSON array, for example [{"name":"email","type":"text","label":"Email","required":true}]. Each field needs name, type and label.');
			}
			return {
				method: 'POST',
				path: '/workflow_forms/create',
				body: compact({
					name: clean(i.name),
					fields,
					description: clean(i.description),
					submit_button_text: clean(i.submit_button_text),
					success_message: clean(i.success_message),
				}),
			};
		},
		shape: (body) => {
			const f = (body.form || {}) as IDataObject;
			return [{ uuid: f.uuid ?? null, id: f.id ?? null, name: f.name ?? null }];
		},
	},
	{
		resource: 'form',
		value: 'duplicate',
		name: 'Duplicate',
		action: 'Duplicate a form',
		description: 'Copies a form',
		fields: [formField, { key: 'name', label: 'New Name', kind: 'string', help: 'Empty uses "<name> (Copy)".' }],
		build: (i) => ({
			method: 'POST',
			path: '/workflow_forms/duplicate',
			body: compact({ uuid: clean(i.form_uuid), name: clean(i.name) }),
		}),
		shape: (body) => [withoutBilling((body.form as IDataObject) || {})],
	},
	{
		resource: 'form',
		value: 'search',
		name: 'Find Form',
		action: 'Find forms',
		description: 'Finds a form by name',
		fields: [{ key: 'name', label: 'Name', kind: 'string', required: true, help: 'The whole name or a part of it.' }],
		build: () => ({ method: 'GET', path: '/workflow_forms/list' }),
		shape: (body, i) => {
			const q = clean(i.name).toLowerCase();
			return rows(formsOf(body).filter((f) => clean(f.name).toLowerCase().includes(q)), 'uuid')
				.slice(0, 10)
				.map(plain);
		},
	},
	// Appointment (9, 0.3.2)
	...APPOINTMENT_OPERATIONS,
];

export function findOperation(resource: string, operation: string): AppOperation | undefined {
	return APP_OPERATIONS.find((o) => o.resource === resource && o.value === operation);
}

/** The API (forms_validate_fields) needs `name` per field. Older examples used `key`: without name, key is sent as name (0.3.1). */
export function formFields(listOf: unknown[]): unknown[] {
	return listOf.map((f) => {
		if (!f || typeof f !== 'object' || Array.isArray(f)) return f;
		const o = f as IDataObject;
		return !clean(o.name) && clean(o.key) ? { ...o, name: clean(o.key) } : f;
	});
}

export const APP_RESOURCES: Array<{ name: string; value: string; notice?: string }> = [
	{ name: 'Analytics', value: 'analytics', notice: 'Each report call uses PaperOffice AI credits.' },
	{ name: 'Capture', value: 'capture', notice: 'Imports need a paid plan (Starter or higher).' },
	{ name: 'Compliance', value: 'compliance' },
	{ name: 'Contact (CRM)', value: 'contact', notice: 'Leads and deals require Sales Lite in the CRM settings.' },
	{ name: 'Form', value: 'form' },
	{ name: 'Helpdesk', value: 'helpdesk' },
	{ name: 'Invoice', value: 'invoice' },
	APPOINTMENT_RESOURCE,
];

/** Forms of a /workflow_forms/list answer. */
export function formsOf(body: IDataObject): IDataObject[] {
	return list(dataOf(body).forms);
}

/** Services of a /compliance/services answer, for the dropdown. */
export function servicesOf(body: IDataObject): Array<{ name: string; value: string; description?: string }> {
	return list(body.services)
		.filter((s) => clean(s.id))
		.map((s) => ({ name: clean(s.name) || clean(s.id), value: clean(s.id), description: clean(s.description) || undefined }));
}

// ── Trigger events (12) ──

const TICKET_FILTERS: AppField[] = [
	{ key: 'status', label: 'Status', kind: 'options', default: 'new', choices: TICKET_STATUS, help: 'Only tickets with this status. Leave empty for all.' },
	{ key: 'priority', label: 'Priority', kind: 'options', default: 'medium', choices: TICKET_PRIORITY, help: HELP.priority },
];

function listTickets(sortField: string, i: IDataObject): AppRequest {
	return {
		method: 'GET',
		path: '/helpdesk/list_tickets',
		qs: compact({ sort_field: sortField, sort_dir: 'desc', limit: 50, page: 1, status: clean(i.status), priority: clean(i.priority) }),
	};
}

function listChanged(path: string): AppRequest {
	return { method: 'GET', path, qs: { sort: 'updated_at', order: 'DESC', limit: 50, page: 1 } };
}

const wsRequired: AppField = { key: 'workspace_id', label: 'Workspace Name or ID', kind: 'workspace', required: true, help: WS_REQUIRED_HELP };
const wsAnalytics: AppField = { key: 'workspace_id', label: 'Workspace Name or ID', kind: 'workspace', help: WS_ANALYTICS_HELP };

export const TRIGGER_EVENTS: TriggerEvent[] = [
	{
		value: 'newMailReceipt',
		name: 'New Inbound Mail Receipt',
		description: 'Triggers when PaperOffice AI receives an email at one of your inbound addresses',
		fields: [
			wsRequired,
			{ key: 'status', label: 'Status', kind: 'options', default: 'ok', choices: RECEIPT_STATUS, help: 'Only receipts with this status. Leave empty for all.' },
		],
		request: (i) => ({
			method: 'GET',
			path: '/inbound_mail/inbound-mail-receipts',
			qs: compact({ workspace_id: idOf(i.workspace_id), status: clean(i.status), limit: 50 }),
		}),
		items: (body) => rows(body.receipts, 'id'),
	},
	{
		value: 'importCompleted',
		name: 'Import Completed',
		description: 'Triggers when an import job finishes (Starter plan or higher)',
		fields: [],
		request: () => ({ method: 'GET', path: '/import/import-jobs-list', qs: { status: 'completed', limit: 50 } }),
		items: (body) => rows(dataOf(body).jobs, 'id'),
	},
	{
		value: 'newInvoice',
		name: 'New Invoice',
		description: 'Triggers when a document classified as an invoice is added to a workspace',
		fields: [wsRequired],
		request: (i) => ({
			method: 'POST',
			path: '/documents/documents-list',
			body: invoiceListBody({ workspace_id: idOf(i.workspace_id), limit: 100, sort: 'created_datetime', order: 'DESC' }),
		}),
		items: (body) => rows(invoiceDocs(body), 'documents_id'),
	},
	{
		value: 'updatedInvoice',
		name: 'Updated Invoice',
		description: 'Triggers when an invoice in a workspace is changed (new data, tags or version)',
		fields: [wsRequired],
		request: (i) => ({
			method: 'POST',
			path: '/documents/documents-list',
			body: invoiceListBody({ workspace_id: idOf(i.workspace_id), limit: 100, sort: 'updated_at', order: 'DESC' }),
		}),
		items: (body) => rows(invoiceDocs(body), 'documents_id', 'modified_datetime'),
	},
	{
		value: 'newComplianceDocument',
		name: 'New Compliance Document',
		description: 'Triggers when a DPA or TOM document is generated in your account',
		fields: [],
		request: () => ({ method: 'GET', path: '/compliance/history', qs: { limit: 50 } }),
		items: (body) =>
			rows(
				list(body.items).map((item) => ({
					...item,
					module_names: list(item.modules)
						.map((m) => clean(m.name))
						.filter(Boolean)
						.join(', '),
				})),
				'contract_no',
			),
	},
	{
		value: 'newTicket',
		name: 'New Ticket',
		description: 'Triggers when a new helpdesk ticket is created',
		fields: TICKET_FILTERS,
		request: (i) => listTickets('created_at', i),
		items: (body) => rows(body.data, 'id'),
	},
	{
		value: 'updatedTicket',
		name: 'Updated Ticket',
		description: 'Triggers when a helpdesk ticket changes (status, priority, assignee or a new message)',
		fields: TICKET_FILTERS,
		request: (i) => listTickets('updated_at', i),
		items: (body) => rows(body.data, 'id', 'updated_at'),
	},
	{
		value: 'contactChanged',
		name: 'New or Updated Contact',
		description: 'Triggers when a contact is created from a document or changed',
		fields: [],
		request: () => listChanged('/relations/list_contacts'),
		items: (body) => rows(body.data, 'id', 'updated_at'),
	},
	{
		value: 'companyChanged',
		name: 'New or Updated Company',
		description: 'Triggers when a company is created from a document or changed',
		fields: [],
		request: () => listChanged('/relations/list_accounts'),
		items: (body) => rows(body.data, 'id', 'updated_at'),
	},
	{
		value: 'newOverdueInvoice',
		name: 'New Overdue Invoice',
		description: 'Triggers when an invoice becomes overdue',
		fields: [
			wsAnalytics,
			{ key: 'days_overdue', label: 'Overdue by at Least (Days)', kind: 'number', default: 0, min: 0, max: 3650, help: HELP.days_overdue },
		],
		request: (i) => ({
			method: 'GET',
			path: '/analytics/financial-overdue',
			qs: compact({
				limit: 100,
				period: 'all',
				workspace_id: idOf(i.workspace_id),
				days_overdue: clampInt(i.days_overdue, 0, 0, 3650),
			}),
		}),
		items: (body) => rows(body.documents, 'pofid', 'due_date'),
	},
	{
		value: 'newDocumentChange',
		name: 'New Document Change',
		description: 'Triggers when a document field, tag or status is changed (document audit trail)',
		fields: [wsAnalytics, { key: 'action', label: 'Action', kind: 'string', help: 'Only changes of this type. Leave empty for all.' }],
		request: (i) => ({
			method: 'GET',
			path: '/analytics/audit-trail',
			qs: compact({ limit: 100, offset: 0, workspace_id: idOf(i.workspace_id), action: clean(i.action) }),
		}),
		items: (body) => rows(body.revisions, 'revision_id'),
	},
	{
		value: 'newFormSubmission',
		name: 'New Form Submission',
		description: 'Triggers when a form receives a new submission',
		fields: [formField],
		request: (i) => ({
			method: 'GET',
			path: '/workflow_forms/submissions',
			qs: compact({ form_uuid: clean(i.form_uuid), limit: 50, page: 1 }),
		}),
		items: (body, i) => rows(dataOf(body).submissions, 'uuid').map((r) => ({ ...r, form_uuid: clean(i.form_uuid) })),
	},
	// Appointment (3, 0.3.2)
	...APPOINTMENT_EVENTS,
];

export function findEvent(value: string): TriggerEvent | undefined {
	return TRIGGER_EVENTS.find((e) => e.value === value);
}

/** Longest list of reported poll IDs kept per event (well above the 50 to 100 items a poll reads). */
export const SEEN_MAX = 1000;

/** State key per event and filter, so a changed filter starts fresh. */
export function seenKey(event: string, input: IDataObject): string {
	const parts = Object.keys(input)
		.sort()
		.map((k) => k + '=' + clean(input[k]))
		.filter((p) => !p.endsWith('='));
	return 'seen_' + event + (parts.length ? '_' + parts.join('&') : '');
}

/**
 * Which items are new since the last poll.
 * items: as the API returns them (newest first), each with _pollId.
 * seen: undefined on the first poll after activation; then all current items count as known and nothing is reported.
 * Returns the fresh items oldest first (at most limit; the rest follow with the next poll) and the new seen list.
 */
export function pickFresh(
	items: IDataObject[],
	seen: string[] | undefined,
	limit: number,
): { fresh: IDataObject[]; seen: string[] } {
	const ids = items.map((it) => clean(it._pollId)).filter(Boolean);
	if (!Array.isArray(seen)) return { fresh: [], seen: ids.slice(0, SEEN_MAX) };
	const known = new Set(seen);
	const newItems = items.filter((it) => clean(it._pollId) && !known.has(clean(it._pollId)));
	const max = Math.max(1, Math.floor(limit) || 1);
	const reported = newItems.slice(-max).reverse();
	const nextSeen = [...reported.map((it) => clean(it._pollId)).reverse(), ...seen].slice(0, SEEN_MAX);
	return { fresh: reported, seen: nextSeen };
}
