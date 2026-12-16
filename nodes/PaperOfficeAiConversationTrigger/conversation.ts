import { createHmac, timingSafeEqual } from 'crypto';
import type { IDataObject } from 'n8n-workflow';
import { PLAN_402 } from '../PaperOfficeAi/shared';

/** Conversation AI webhook events (contract VERTRAG_CONVWEBHOOK v1.2). */
export const EVENTS = ['conversation.started', 'conversation.ended'] as const;
export const CHANNELS = ['phone', 'webchat', 'sms'] as const;
export const UNKNOWN_EVENT_MESSAGE =
	'PaperOffice AI does not send conversation events to webhooks yet, so this trigger cannot be turned on. (error code: WEBHOOK_UNKNOWN_EVENT)';
export const PLAN_MESSAGE = PLAN_402;

function str(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const text = String(value).trim();
	return text === '' ? null : text;
}

function num(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

/** Agent IDs (pa_…), comma separated. Returns null for empty input and throws for invalid IDs. */
export function agentFilter(input: unknown): string[] | null {
	const parts = String(input ?? '')
		.split(',')
		.map((p) => p.trim())
		.filter((p) => p !== '');
	if (!parts.length) return null;
	for (const p of parts) {
		if (!/^[A-Za-z0-9_-]{1,120}$/.test(p)) {
			throw new Error('Agent ID is not valid. Copy the agent ID (pa_…) from Conversation AI or leave the field empty.');
		}
	}
	return Array.from(new Set(parts));
}

export function channelFilter(input: unknown): string[] | null {
	const value = String(input ?? '').trim();
	if (value === '') return null;
	if (!(CHANNELS as readonly string[]).includes(value)) throw new Error('Channel must be phone, webchat or sms.');
	return [value];
}

export function buildFilters(agentIds: unknown, channel: unknown): IDataObject {
	const filters: IDataObject = {};
	const agents = agentFilter(agentIds);
	const channels = channelFilter(channel);
	if (agents) filters.agent_uuids = agents;
	if (channels) filters.channels = channels;
	return filters;
}

/** Sender: 'sha256=' + HMAC-SHA256(raw body, secret), header X-PaperOffice-Signature. */
export function signatureOk(secret: string, raw: Buffer | string, header: unknown): boolean {
	if (!secret || typeof header !== 'string') return false;
	const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
	if (!m) return false;
	const want = createHmac('sha256', secret).update(raw).digest();
	const got = Buffer.from(m[1], 'hex');
	return got.length === want.length && timingSafeEqual(got, want);
}

/** Flat item for one event. Returns null for test.ping and for other events. */
export function mapEvent(body: IDataObject, event: string): IDataObject | null {
	if (!body || typeof body !== 'object' || body.event_type !== event) return null;
	const data = (body.data && typeof body.data === 'object' ? body.data : {}) as IDataObject;
	const contact = (data.contact && typeof data.contact === 'object' && !Array.isArray(data.contact) ? data.contact : {}) as IDataObject;
	const item: IDataObject = {
		conversationId: str(data.conversation_id),
		agentId: str(data.agent_uuid),
		agentName: str(data.agent_name),
		channel: str(data.channel),
		direction: str(data.direction),
		language: str(data.language),
		country: str(data.country),
		city: str(data.city),
		contactPhone: str(contact.phone),
		contactEmail: str(contact.email),
		contactName: str(contact.name),
		contactCompany: str(contact.company),
		contactRecognized: typeof contact.recognized === 'boolean' ? contact.recognized : null,
		contactId: str(contact.contact_id),
		startedAt: str(data.started_at),
		isTest: typeof data.is_test === 'boolean' ? data.is_test : null,
	};
	if (event === 'conversation.ended') {
		const summary = str(data.summary);
		Object.assign(item, {
			endedAt: str(data.ended_at),
			durationSeconds: num(data.duration_s),
			outcome: str(data.outcome),
			endedBy: str(data.ended_by),
			summary: summary ? summary.slice(0, 4000) : null,
			transcriptUrl: str(data.transcript_url),
		});
	}
	return Object.assign(item, { eventType: str(body.event_type), eventId: str(body.event_id), eventTime: str(body.timestamp) });
}
