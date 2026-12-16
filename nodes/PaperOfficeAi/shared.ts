/**
 * Pure helpers without network calls, so they can be unit tested without the API.
 * Field mapping and error texts follow the PaperOffice AI apps for Zapier and Make.
 */
import type { IDataObject } from 'n8n-workflow';

export const API_HOST = 'api.paperoffice.ai';
export const API_BASE = 'https://api.paperoffice.ai/latest';
export const DOCS_URL = 'https://api.paperoffice.ai/latest/docs/llms.txt';
export const KEY_PAGE = 'https://app.paperoffice.ai/en/paperoffice-account/api';

export function clean(value: unknown): string {
	if (value === undefined || value === null) return '';
	return String(value).trim();
}

export function messageOf(data: unknown): string {
	const fallback = 'PaperOffice AI returned an error.';
	if (!data) return fallback;
	if (typeof data === 'string') return data.trim() ? data.trim().slice(0, 500) : fallback;
	const obj = data as IDataObject;
	if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
	if (obj.message && typeof obj.message === 'object') {
		const msg = obj.message as IDataObject;
		return clean(msg.external) || clean(msg.internal) || fallback;
	}
	if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
	return fallback;
}

/**
 * Fixed text for HTTP 402, used instead of the server text, which may name amounts.
 * Same sentence as PLAN_402 in the PaperOffice AI app for Zapier.
 */
export const PLAN_402 = 'Your PaperOffice AI account cannot run this step. Check your plan in PaperOffice AI.';

/** Error code only when it looks like a code (no free text that could carry numbers or amounts). */
function codeLike(code: string): string {
	return /^[A-Z][A-Z0-9_]{2,40}$/.test(code) ? code : '';
}

export function formatError(data: unknown, status?: number | string): string {
	const obj = data && typeof data === 'object' ? (data as IDataObject) : {};
	const errCode = codeLike(clean(obj.error));
	const code = clean(obj.code) || clean(obj.error_code) || (errCode && messageOf(data) !== errCode ? errCode : '');
	if (Number(status) === 402) {
		const safe = codeLike(code);
		return '[402] ' + PLAN_402 + (safe ? ' (error code: ' + safe + ')' : '');
	}
	let out = '[' + (status || 'error') + '] ' + messageOf(data);
	if (code) out += ' (error code: ' + code + ')';
	if (obj.job_id) out += ' (job ID: ' + clean(obj.job_id) + ')';
	return out;
}

/**
 * The error object handed to NodeApiError. n8n copies message and description from it into the error view,
 * so for 402 and 429 only the fixed text goes in, never the server text.
 */
export function errorDetails(data: unknown, status: number, message: string): IDataObject {
	if (status === 402 || status === 429) {
		const obj = data && typeof data === 'object' ? (data as IDataObject) : {};
		const safe = codeLike(clean(obj.code) || clean(obj.error_code));
		return safe ? { message, code: safe } : { message };
	}
	return data && typeof data === 'object' ? (data as IDataObject) : { message };
}

/** Longest Retry-After (seconds) that the node waits for before it sends a request once more. */
export const RETRY_AFTER_MAX_SECONDS = 120;

export const RATE_LIMIT_MESSAGE =
	'[429] PaperOffice AI refused the request and did not ask for a short wait. The account may have no credits left, or the IP address may be temporarily blocked. Check the account in PaperOffice AI and try again later.';

/** Retry-After as seconds (number of seconds or HTTP date). Missing or invalid gives null. */
export function parseRetryAfter(value: unknown, nowMs: number = Date.now()): number | null {
	const raw = Array.isArray(value) ? value[0] : value;
	const text = clean(raw);
	if (!text) return null;
	if (/^[0-9]+$/.test(text)) return Number(text);
	if (/^[0-9]+\.[0-9]+$/.test(text)) return Math.ceil(Number(text));
	// An HTTP date always names weekday and month; bare numbers like "-5" are invalid, not a date
	if (!/[A-Za-z]{3}/.test(text)) return null;
	const at = Date.parse(text);
	if (!Number.isFinite(at)) return null;
	return Math.max(0, Math.ceil((at - nowMs) / 1000));
}

export interface RateLimitDecision {
	retry: boolean;
	waitMs: number;
	message: string;
}

/**
 * What to do with an HTTP 429.
 * - Retry-After present and at most 120 s, first attempt, resend allowed: wait that long and send once more.
 * - Anything else: no resend, throw with a clear message.
 * attempt = number of resends already made for this request (0 or 1). Poll triggers pass allowRetry = false,
 * so a poll makes at most one request per endpoint.
 */
export function decide429(retryAfter: unknown, attempt: number, allowRetry = true, nowMs: number = Date.now()): RateLimitDecision {
	const seconds = parseRetryAfter(retryAfter, nowMs);
	const shortWait = seconds !== null && seconds <= RETRY_AFTER_MAX_SECONDS;
	if (shortWait && allowRetry && attempt < 1) {
		return { retry: true, waitMs: (seconds as number) * 1000, message: '' };
	}
	if (shortWait && attempt >= 1) {
		return {
			retry: false,
			waitMs: 0,
			message:
				'[429] PaperOffice AI refused the request again after a wait of ' + seconds + ' seconds. The account may have no credits left, or the IP address may be temporarily blocked. Check the account in PaperOffice AI and try again later.',
		};
	}
	if (shortWait) {
		return {
			retry: false,
			waitMs: 0,
			message: '[429] PaperOffice AI asked to wait ' + seconds + ' seconds. The trigger does not resend within the same poll; the next poll tries again.',
		};
	}
	return { retry: false, waitMs: 0, message: RATE_LIMIT_MESSAGE };
}

/** Error code from an API body (`code`, `error_code`, or `error` when it looks like a code). */
export function apiCodeOf(data: unknown): string {
	const obj = data && typeof data === 'object' ? (data as IDataObject) : {};
	return codeLike(clean(obj.code)) || codeLike(clean(obj.error_code)) || codeLike(clean(obj.error));
}

/** Codes that really mean "the key is missing, wrong or of the wrong type". */
export const KEY_CODES = /^(AUTH_|AUTHENTICATION_|NOT_AUTHENTICATED$|UNAUTHORI[SZ]ED$|TOKEN_|INVALID_(API_)?(KEY|TOKEN)|API_KEY_)/;

/**
 * Key hint for 401, and for 403 only when the API names no code or a key code.
 * A 403 with another code (for example PLAN_REQUIRED, INBOUND_MAIL_NOT_ENABLED, MODULE_ACCESS_DENIED)
 * returns '' so that formatError shows the server message and the code.
 */
export function keyHint(status: number, data?: unknown): string {
	if (status !== 401 && status !== 403) return '';
	const code = apiCodeOf(data);
	if (status === 403 && code && !KEY_CODES.test(code)) return '';
	return 'PaperOffice AI rejected the API key (HTTP ' + status + '). Create a User token (po_ut_…) under Account → API: ' + KEY_PAGE + (code ? ' (error code: ' + code + ')' : '');
}

export function jobStatusOf(data: unknown): string {
	const obj = (data || {}) as IDataObject;
	return clean(obj.job_status || obj.status).toLowerCase();
}

export function isFinal(status: string): boolean {
	return status === 'completed' || status === 'failed' || status === 'error' || status === 'cancelled';
}

function safeNumber(raw: unknown): number | null {
	if (raw === undefined || raw === null || raw === '' || raw === 'VALUE_MISSING') return null;
	const text = String(raw).trim();
	if (!/^-?[0-9]+(\.[0-9]+)?$/.test(text)) return null;
	return Number(text);
}

function pagesList(result: unknown): IDataObject[] {
	const raw = result && (result as IDataObject).pages_idp;
	if (Array.isArray(raw)) return raw as IDataObject[];
	if (raw && typeof raw === 'object') return Object.values(raw as IDataObject) as IDataObject[];
	return [];
}

/** The page with the most suggested fields carries the document level values. */
function bestPage(result: unknown): IDataObject | null {
	let best: IDataObject | null = null;
	let bestCount = -1;
	for (const page of pagesList(result)) {
		const fields = page && (page.suggested_fields as IDataObject | IDataObject[] | undefined);
		if (!fields || typeof fields !== 'object') continue;
		const count = Array.isArray(fields) ? fields.length : Object.keys(fields).length;
		if (count > bestCount) {
			best = page;
			bestCount = count;
		}
	}
	return best;
}

/** suggested_fields is an object keyed by field, or an array of { key | category, value, value_raw }. */
function suggested(page: IDataObject | null, key: string): IDataObject | null {
	const fields = page && (page.suggested_fields as IDataObject | IDataObject[] | undefined);
	if (!fields) return null;
	const item = Array.isArray(fields)
		? fields.find((x) => x && (x.key === key || x.category === key))
		: (fields[key] as IDataObject | undefined);
	if (!item || typeof item !== 'object' || item.value === 'VALUE_MISSING') return null;
	return item;
}

function textField(page: IDataObject | null, key: string): string | null {
	const item = suggested(page, key);
	if (!item || item.value === undefined || item.value === null || item.value === '') return null;
	return String(item.value);
}

function rawField(page: IDataObject | null, key: string): string | null {
	const item = suggested(page, key);
	if (!item) return null;
	const raw = item.value_raw;
	if (raw === undefined || raw === null || raw === '' || raw === 'VALUE_MISSING') return null;
	return String(raw);
}

function amountField(page: IDataObject | null, key: string): number | null {
	const item = suggested(page, key);
	return item ? safeNumber(item.value_raw) : null;
}

function listField(page: IDataObject | null, key: string): unknown {
	const item = suggested(page, key);
	return item ? item.value : null;
}

/** Invoice fields of a finished extraction job (idp_collection invoice). */
export function mapInvoice(job: IDataObject): IDataObject {
	const page = bestPage(job && (job.result || job.job_result));
	return {
		invoiceNumber: textField(page, '_invoice_number'),
		invoiceDate: rawField(page, '_invoice_date'),
		dueDate: rawField(page, '_payment_due_date'),
		supplierName: textField(page, '_supplier_name'),
		supplierAddress: textField(page, '_supplier_address'),
		supplierVatId: textField(page, '_supplier_vat_id'),
		customerName: textField(page, '_customer_name'),
		customerNumber: textField(page, '_customer_number'),
		customerAddress: textField(page, '_customer_address'),
		orderNumber: textField(page, '_order_number'),
		netAmount: amountField(page, '_net_amount'),
		vatAmount: amountField(page, '_vat_amount'),
		totalAmount: amountField(page, '_total_amount'),
		currency: textField(page, '_currency'),
		paymentTerms: textField(page, '_payment_terms'),
		iban: textField(page, '_creditor_iban'),
		bic: textField(page, '_creditor_bic'),
		bankName: textField(page, '_creditor_bank_name'),
		lineItems: listField(page, '_line_items') as IDataObject[] | null,
		vatBreakdown: listField(page, '_vat_breakdown') as IDataObject[] | null,
		missingRequiredCount:
			page && page.__document__data__idp__missing_required_count != null
				? Number(page.__document__data__idp__missing_required_count)
				: null,
	};
}

/** All suggested fields of the best page as { key: value }, for collections other than invoice. */
export function flatFields(job: IDataObject): IDataObject {
	const page = bestPage(job && (job.result || job.job_result));
	const out: IDataObject = {};
	const fields = page && (page.suggested_fields as IDataObject | IDataObject[] | undefined);
	if (!fields) return out;
	const entries: Array<[string, IDataObject]> = Array.isArray(fields)
		? fields.filter((f) => f && (f.key || f.category)).map((f) => [String(f.key || f.category), f])
		: (Object.entries(fields) as Array<[string, IDataObject]>);
	for (const [key, item] of entries) {
		if (!item || typeof item !== 'object' || item.value === 'VALUE_MISSING') continue;
		out[key.replace(/^_+/, '')] = item.value as IDataObject[keyof IDataObject];
	}
	return out;
}

/** First download link of a redaction that points to the API host; any other host is refused. */
export function redactedPdfUrl(result: unknown): string {
	const raw = result && (result as IDataObject).anonymized_pdf;
	const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
	let foreign = false;
	for (const item of list) {
		if (typeof item !== 'string') continue;
		if (item.startsWith('https://' + API_HOST + '/')) return item;
		if (item.startsWith('http')) foreign = true;
	}
	if (foreign) {
		throw new Error('The redacted PDF link does not point to https://' + API_HOST + '/. The download was stopped so that the API key is not sent to another host.');
	}
	throw new Error('The redaction finished without a download link.');
}

export function redactStats(result: unknown): IDataObject {
	const detected = ((result && (result as IDataObject).detected_pii) || {}) as IDataObject;
	const boxes = Array.isArray(detected.redact_box_ids) ? detected.redact_box_ids.length : 0;
	const partial = Array.isArray(detected.partial_redactions) ? detected.partial_redactions.length : 0;
	const perPage = detected.redact_boxes_per_page;
	return {
		redactMode: detected.redact_mode || null,
		redactedRegions: boxes + partial,
		pagesWithRedactions: perPage && typeof perPage === 'object' ? Object.keys(perPage).length : null,
	};
}

export function redactedName(source: string): string {
	const base = clean(source).replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'document';
	return base + '_redacted.pdf';
}

export function isPdf(buffer: Buffer): boolean {
	return !!buffer && buffer.length >= 5 && buffer.subarray(0, 5).toString('utf8') === '%PDF-';
}

/** multipart/form-data without dependencies. */
export function buildMultipart(
	fields: IDataObject,
	file: { fieldName: string; buffer: Buffer; fileName: string; mimeType: string },
): { body: Buffer; contentType: string } {
	const boundary = '----PaperOfficeN8n' + Date.now().toString(16) + Math.random().toString(16).slice(2);
	const parts: Buffer[] = [];
	for (const [name, value] of Object.entries(fields)) {
		if (value === undefined || value === null || value === '') continue;
		parts.push(
			Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n' + String(value) + '\r\n', 'utf8'),
		);
	}
	const safeName = file.fileName.replace(/["\r\n]/g, '_');
	parts.push(
		Buffer.from(
			'--' + boundary + '\r\nContent-Disposition: form-data; name="' + file.fieldName + '"; filename="' + safeName + '"\r\nContent-Type: ' + (file.mimeType || 'application/octet-stream') + '\r\n\r\n',
			'utf8',
		),
	);
	parts.push(file.buffer);
	parts.push(Buffer.from('\r\n--' + boundary + '--\r\n', 'utf8'));
	return { body: Buffer.concat(parts), contentType: 'multipart/form-data; boundary=' + boundary };
}

/** Removes billing details from responses so the output only carries document data. */
export function withoutBilling(data: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(data || {})) {
		if (key === '_billing' || key === '_billing_summary') continue;
		out[key] = value;
	}
	return out;
}

// ── Helpers for the apps added in 0.3.0 (ported from the PaperOffice AI app 1.6.0 for Zapier) ──

/**
 * Helpdesk and CRM endpoints report many errors with HTTP 200 and success:false.
 * Returns the error text, or '' when the body is fine.
 */
export function bodyProblem(data: unknown, status?: number): string {
	if (!data || typeof data !== 'object' || Buffer.isBuffer(data)) return '';
	const obj = data as IDataObject;
	if (obj.success === false || obj.status === 'error') return formatError(obj, status || 200);
	return '';
}

/** Only values that are set. Strings are trimmed, empty strings are dropped, numbers stay numbers. */
export function compact(obj: IDataObject | undefined): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(obj || {})) {
		if (value === undefined || value === null) continue;
		if (typeof value === 'string' && value.trim() === '') continue;
		out[key] = typeof value === 'string' ? value.trim() : value;
	}
	return out;
}

/** Poll ID: "new" events use the stable ID; "updated" events use ID + change time, so every change is reported once. */
export function pollId(item: IDataObject | undefined, idKey: string, changedKey?: string): string {
	const raw = item ? item[idKey] : undefined;
	const id = raw !== undefined && raw !== null ? String(raw) : '';
	if (!id) return '';
	if (!changedKey) return id;
	const changed = clean((item as IDataObject)[changedKey] || (item as IDataObject).created_at || '');
	return changed ? id + '@' + changed : id;
}

/** Objects from a list, each with its poll ID in _pollId. Items without an ID are dropped. */
export function rows(list: unknown, idKey: string, changedKey?: string): IDataObject[] {
	return (Array.isArray(list) ? list : [])
		.filter((item): item is IDataObject => !!item && typeof item === 'object' && !Array.isArray(item))
		.map((item) => ({ ...item, _pollId: pollId(item, idKey, changedKey) }))
		.filter((item) => item._pollId);
}

/** Key/value object, or JSON text of an object. */
export function objectFrom(value: unknown, label?: string): IDataObject {
	if (value === undefined || value === null || value === '') return {};
	if (typeof value === 'object' && !Array.isArray(value)) return value as IDataObject;
	try {
		const parsed: unknown = JSON.parse(String(value));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as IDataObject;
	} catch {
		// error below
	}
	throw new Error((label || 'The field') + ' must be a JSON object, for example {"name": "Ada"}.');
}

/** Array, JSON text of an array, or a comma-separated list. */
export function arrayFrom(value: unknown, label?: string): unknown[] {
	if (Array.isArray(value)) return value;
	if (value === undefined || value === null || value === '') return [];
	const text = String(value).trim();
	if (text.startsWith('[')) {
		try {
			const parsed: unknown = JSON.parse(text);
			if (Array.isArray(parsed)) return parsed;
		} catch {
			// error below
		}
		throw new Error((label || 'The field') + ' must be a JSON array.');
	}
	return text
		.split(',')
		.map((part) => part.trim())
		.filter(Boolean);
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
	if (value === undefined || value === null || value === '') return fallback;
	const n = Number(value);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, Math.floor(n)));
}

/** File name from a Content-Disposition header, always ending in .pdf. */
export function pdfName(disposition: unknown, fallback: string): string {
	const text = clean(Array.isArray(disposition) ? disposition[0] : disposition);
	let name = '';
	const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(text);
	if (star) {
		try {
			name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
		} catch {
			name = '';
		}
	}
	if (!name) {
		const plain = /filename\s*=\s*("?)([^";]+)\1/i.exec(text);
		if (plain) name = plain[2].trim();
	}
	name = name.replace(/[\\/]/g, '_') || fallback;
	return /\.pdf$/i.test(name) ? name : name + '.pdf';
}
