/**
 * Appointment (0.3.2): bookings of the PaperOffice AI booking page (calendar_ai), ported from the Zapier app 1.6.1
 * (apps160/appointments.js). Paths /calendar_ai/<command>; answers {status, data} or {status: 'error', code, message}.
 * Pure: no network calls. The booking window of the events runs from yesterday to 60 days ahead (the API allows 62 days per call).
 */
import type { IDataObject } from 'n8n-workflow';
import type { AppField, AppOperation, AppRequest, TriggerEvent } from './apps';
import { clampInt, clean, compact, rows } from './shared';

const BASE = '/calendar_ai/';
const DAY = 86400000;
export const WINDOW_BACK_DAYS = 1;
export const WINDOW_AHEAD_DAYS = 60;
/** Items read per poll (one request, the API pages at 200). */
const LIST_LIMIT = 200;

/** The 21 offered languages (20 + ro). Other values fall back to en on the API. */
export const BOOKING_LANGS: Array<[string, string]> = [
	['en', 'English'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['nl', 'Dutch'], ['pt', 'Portuguese'],
	['pl', 'Polish'], ['ro', 'Romanian'], ['sv', 'Swedish'], ['da', 'Danish'], ['fi', 'Finnish'], ['cs', 'Czech'], ['sr', 'Serbian'],
	['bg', 'Bulgarian'], ['tr', 'Turkish'], ['ru', 'Russian'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ko', 'Korean'], ['ar', 'Arabic'],
];
const BOOKING_STATUS: Array<[string, string]> = [
	['confirmed', 'Confirmed'],
	['pending', 'Pending (waits for your confirmation)'],
	['held', 'Held (not yet completed by the guest)'],
];

export const APPOINTMENT_RESOURCE = {
	name: 'Appointment',
	value: 'appointment',
	notice: 'Appointments need the PaperOffice AI booking page (calendar). It is not yet available for every account; without it the API answers with an error.',
};

// ── pure helpers ──

function iso(ms: number): string {
	return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Poll window: from yesterday to 60 days ahead. */
export function bookingWindow(nowMs: number = Date.now()): { from: string; to: string } {
	return { from: iso(nowMs - WINDOW_BACK_DAYS * DAY), to: iso(nowMs + WINDOW_AHEAD_DAYS * DAY) };
}

function dataOf(body: IDataObject): IDataObject {
	return body && typeof body.data === 'object' && body.data ? (body.data as IDataObject) : {};
}

function bookings(body: IDataObject): IDataObject[] {
	const list = dataOf(body).bookings;
	return (Array.isArray(list) ? list : []).filter((b): b is IDataObject => !!b && typeof b === 'object' && !Array.isArray(b) && !!clean(b.id));
}

/** A booking as returned by the API plus booking_id (the UUID as text). manage_token is never passed on. */
export function bookingRow(b: IDataObject): IDataObject {
	const row: IDataObject = { ...b, booking_id: clean(b.id) };
	delete row.manage_token;
	return row;
}

function newestFirst(list: IDataObject[]): IDataObject[] {
	return [...list].sort((a, b) => clean(b.created_at).localeCompare(clean(a.created_at)));
}

function changed(body: IDataObject): IDataObject[] {
	const d = dataOf(body);
	const booking = d.booking && typeof d.booking === 'object' ? (d.booking as IDataObject) : undefined;
	return booking ? [{ ...bookingRow(booking), changed: d.changed === true }] : [];
}

function userId(value: unknown): number | undefined {
	const n = Number(clean(value));
	return clean(value) && Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

// ── fields ──

const meetingTypeRequired: AppField = {
	key: 'meeting_type_id',
	label: 'Meeting Type Name or ID',
	kind: 'meetingType',
	required: true,
	help: 'The meeting type to book.',
};
const meetingTypeFilter: AppField = {
	key: 'meeting_type_id',
	label: 'Meeting Type Name or ID',
	kind: 'meetingType',
	help: 'Only bookings of this meeting type. Leave empty for all.',
};
const bookingId: AppField = {
	key: 'booking_id',
	label: 'Booking ID',
	kind: 'string',
	required: true,
	help: 'The booking ID, for example from the New Booking event or Get Many.',
};
const timezone: AppField = {
	key: 'timezone',
	label: 'Time Zone',
	kind: 'string',
	help: 'Time zone of the returned times, for example Europe/Madrid. Empty uses the booking page time zone.',
};
const hostUserId: AppField = {
	key: 'owner_user_id',
	label: 'Host User ID',
	kind: 'number',
	min: 0,
	help: 'Numeric user ID of the host. Only owners and admins can book for others. Empty picks a host.',
};
const notes: AppField = { key: 'notes', label: 'Notes', kind: 'text', help: 'Notes from or about the guest, up to 2000 characters.' };

function listRequest(input: IDataObject, extra: IDataObject = {}): AppRequest {
	return {
		method: 'GET',
		path: BASE + 'bookings_list',
		qs: compact({
			...bookingWindow(),
			meeting_type_id: clean(input.meeting_type_id),
			timezone: clean(input.timezone),
			limit: LIST_LIMIT,
			...extra,
		}),
	};
}

// ── operations ──

export const APPOINTMENT_OPERATIONS: AppOperation[] = [
	{
		resource: 'appointment',
		value: 'create',
		name: 'Create',
		action: 'Create a booking',
		description: 'Books a meeting for a guest at a given time and emails the guest a confirmation',
		fields: [
			meetingTypeRequired,
			{ key: 'start', label: 'Start', kind: 'dateTime', required: true, help: 'Start of the meeting, for example 2026-12-15T10:00:00+01:00. Use Get Available Times to get a valid start.' },
			{ key: 'invitee_name', label: 'Guest Name', kind: 'string', required: true, help: 'Full name of the guest, for example Ada Lovelace.' },
			{ key: 'invitee_email', label: 'Guest Email', kind: 'string', required: true, help: 'Email address of the guest. The confirmation goes to this address.' },
			{ key: 'invitee_phone', label: 'Guest Phone', kind: 'string', help: 'Phone number of the guest in international format, for example +34 600 000 000.' },
			{ key: 'invitee_lang', label: 'Guest Language', kind: 'options', choices: BOOKING_LANGS, default: 'en', help: 'Language of the emails to the guest. Empty uses English.' },
			notes,
			hostUserId,
			{ key: 'client_request_id', label: 'Request ID', kind: 'string', help: 'Optional unique key, for example the execution ID. The same key never creates a second booking.' },
			timezone,
		],
		build: (i) => {
			const invitee = compact({ name: clean(i.invitee_name), email: clean(i.invitee_email), phone: clean(i.invitee_phone), lang: clean(i.invitee_lang), notes: clean(i.notes) });
			return {
				method: 'POST',
				path: BASE + 'booking_create',
				body: compact({
					meeting_type_id: clean(i.meeting_type_id),
					start: clean(i.start),
					invitee,
					owner_user_id: userId(i.owner_user_id),
					client_request_id: clean(i.client_request_id),
					timezone: clean(i.timezone),
				}),
			};
		},
		shape: (body) => {
			const d = dataOf(body);
			const booking = d.booking && typeof d.booking === 'object' ? (d.booking as IDataObject) : undefined;
			return booking ? [{ ...bookingRow(booking), idempotent_replay: d.idempotent_replay === true }] : [];
		},
	},
	{
		resource: 'appointment',
		value: 'cancel',
		name: 'Cancel',
		action: 'Cancel a booking',
		description: 'Cancels a booking and emails the guest about it',
		fields: [bookingId, timezone],
		build: (i) => ({ method: 'POST', path: BASE + 'booking_cancel', body: compact({ id: clean(i.booking_id), timezone: clean(i.timezone) }) }),
		shape: changed,
	},
	{
		resource: 'appointment',
		value: 'reschedule',
		name: 'Reschedule',
		action: 'Reschedule a booking',
		description: 'Moves a booking to a new start time and emails the guest about it; the length stays the same',
		fields: [
			bookingId,
			{ key: 'start', label: 'New Start', kind: 'dateTime', required: true, help: 'New start of the meeting, for example 2026-12-16T12:00:00+01:00. The length stays the same.' },
			timezone,
		],
		build: (i) => ({ method: 'POST', path: BASE + 'booking_reschedule', body: compact({ id: clean(i.booking_id), start: clean(i.start), timezone: clean(i.timezone) }) }),
		shape: changed,
	},
	{
		resource: 'appointment',
		value: 'confirm',
		name: 'Confirm',
		action: 'Confirm a pending booking',
		description: 'Confirms a pending booking and emails the guest a confirmation',
		fields: [bookingId, timezone],
		build: (i) => ({ method: 'POST', path: BASE + 'booking_confirm', body: compact({ id: clean(i.booking_id), timezone: clean(i.timezone) }) }),
		shape: changed,
	},
	{
		resource: 'appointment',
		value: 'update',
		name: 'Update',
		action: 'Update a booking',
		description: 'Changes the location or the notes of a booking',
		fields: [
			bookingId,
			{ key: 'location', label: 'Location', kind: 'string', help: 'New place or meeting link, up to 255 characters. Empty keeps the current one.' },
			{ key: 'notes', label: 'Notes', kind: 'text', help: 'New notes, up to 2000 characters. Empty keeps the current notes.' },
			timezone,
		],
		collection: 'updateFields',
		build: (i) => {
			if (!clean(i.location) && !clean(i.notes)) throw new Error('Enter a new location or new notes.');
			return { method: 'POST', path: BASE + 'booking_update', body: compact({ id: clean(i.booking_id), location: clean(i.location), notes: clean(i.notes), timezone: clean(i.timezone) }) };
		},
		shape: changed,
	},
	{
		resource: 'appointment',
		value: 'get',
		name: 'Get',
		action: 'Get a booking',
		description: 'Returns one booking by its ID',
		fields: [bookingId, timezone],
		build: (i) => ({ method: 'GET', path: BASE + 'booking_get', qs: compact({ id: clean(i.booking_id), timezone: clean(i.timezone) }) }),
		shape: (body) => {
			const d = dataOf(body);
			return d.booking && typeof d.booking === 'object' ? [bookingRow(d.booking as IDataObject)] : [];
		},
	},
	{
		resource: 'appointment',
		value: 'getMany',
		name: 'Get Many',
		action: 'Get many bookings',
		description: 'Returns bookings from yesterday up to 60 days ahead, optionally only those of one guest, meeting type or status',
		fields: [
			{ key: 'limit', label: 'Limit', kind: 'number', required: true, default: 50, min: 1, max: 200, help: 'Max number of results to return' },
			{ key: 'invitee_email', label: 'Guest Email', kind: 'string', help: 'Only bookings of the guest with this email address.' },
			meetingTypeFilter,
			{ key: 'status', label: 'Status', kind: 'options', choices: BOOKING_STATUS, default: '', help: 'Only bookings with this status. Empty returns all except cancelled ones.' },
			timezone,
		],
		build: (i) => listRequest(i, { status: clean(i.status) }),
		shape: (body, i) => {
			const email = clean(i.invitee_email).toLowerCase();
			const status = clean(i.status);
			return newestFirst(bookings(body))
				.filter((b) => status || clean(b.status) !== 'cancelled')
				.filter((b) => !email || clean(b.invitee && (b.invitee as IDataObject).email).toLowerCase() === email)
				.slice(0, clampInt(i.limit, 50, 1, 200))
				.map(bookingRow);
		},
	},
	{
		resource: 'appointment',
		value: 'getAvailableTimes',
		name: 'Get Available Times',
		action: 'Get available times',
		description: 'Returns start times that can still be booked for a meeting type',
		fields: [
			meetingTypeRequired,
			{ key: 'from', label: 'From', kind: 'dateTime', help: 'Earliest start to look at. Empty means now.' },
			{ key: 'to', label: 'To', kind: 'dateTime', help: 'Latest start to look at, at most 31 days after From. Empty means 7 days after From.' },
			{ ...hostUserId, help: 'Only times of this host (numeric user ID). Empty looks at all hosts.' },
			timezone,
		],
		build: (i) => ({
			method: 'GET',
			path: BASE + 'booking_slots_get',
			qs: compact({ meeting_type_id: clean(i.meeting_type_id), from: clean(i.from), to: clean(i.to), timezone: clean(i.timezone), owner_user_id: userId(i.owner_user_id) }),
		}),
		shape: (body) => {
			const d = dataOf(body);
			const slots = Array.isArray(d.slots) ? (d.slots as IDataObject[]) : [];
			return slots
				.filter((s) => s && clean(s.start))
				.map((s) => ({ start: s.start, end: s.end ?? null, owner_user_ids: Array.isArray(s.owner_user_ids) ? s.owner_user_ids : [], timezone: clean(d.timezone) }));
		},
	},
	{
		resource: 'appointment',
		value: 'getMeetingTypes',
		name: 'Get Meeting Types',
		action: 'Get the meeting types',
		description: 'Returns the meeting types of the booking page, with ID, name and length',
		fields: [],
		build: () => ({ method: 'GET', path: BASE + 'meeting_types_list' }),
		shape: (body) => meetingTypes(body),
	},
];

/** Meeting types of a meeting_types_list answer. */
export function meetingTypes(body: IDataObject): IDataObject[] {
	const list = dataOf(body).meeting_types;
	return (Array.isArray(list) ? list : []).filter((m): m is IDataObject => !!m && typeof m === 'object' && !Array.isArray(m) && !!clean(m.id));
}

// ── events ──

export const APPOINTMENT_EVENTS: TriggerEvent[] = [
	{
		value: 'newBooking',
		name: 'New Booking',
		description: 'Triggers when a new booking is made, for a time from yesterday up to 60 days ahead',
		fields: [
			meetingTypeFilter,
			{ key: 'status', label: 'Status', kind: 'options', choices: BOOKING_STATUS, default: '', help: 'Only bookings with this status. Empty reports all except cancelled ones.' },
			timezone,
		],
		request: (i) => listRequest(i, { status: clean(i.status) }),
		items: (body, i) =>
			rows(
				newestFirst(bookings(body))
					.filter((b) => clean(i.status) || clean(b.status) !== 'cancelled')
					.map(bookingRow),
				'id',
			),
	},
	{
		value: 'bookingCancelled',
		name: 'Booking Cancelled',
		description: 'Triggers when a booking is cancelled, by you or by the guest',
		fields: [meetingTypeFilter, timezone],
		request: (i) => listRequest(i, { status: 'cancelled' }),
		items: (body) =>
			rows(
				bookings(body)
					.filter((b) => clean(b.status) === 'cancelled')
					.sort((a, b) => clean(b.cancelled_at).localeCompare(clean(a.cancelled_at)))
					.map(bookingRow),
				'id',
			),
	},
	{
		value: 'bookingRescheduled',
		name: 'Booking Rescheduled',
		description: 'Triggers each time a booking is moved to a new time',
		fields: [meetingTypeFilter, timezone],
		request: (i) => listRequest(i),
		items: (body) =>
			// sequence rises with every change (0 on creation); the poll ID is id@sequence, so each move is reported once
			rows(
				newestFirst(bookings(body))
					.filter((b) => Number(b.sequence) > 0 && clean(b.status) !== 'cancelled')
					.map(bookingRow),
				'id',
				'sequence',
			),
	},
];
