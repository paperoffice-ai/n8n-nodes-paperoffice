import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { collectInput, findEvent, pickFresh, plain, seenKey } from '../PaperOfficeAi/apps';
import type { TriggerEvent } from '../PaperOfficeAi/apps';
import {
	NEW_DOCUMENT,
	triggerCreditNotice,
	triggerEventFields,
	triggerEventProperty,
	triggerWorkspaceEvents,
} from '../PaperOfficeAi/AppsDescription';
import { apiRequest } from '../PaperOfficeAi/GenericFunctions';
import { getComplianceServices, getMeetingTypes, getWorkspaces } from '../PaperOfficeAi/LoadOptions';
import { withoutBilling } from '../PaperOfficeAi/shared';

/**
 * Polls PaperOffice AI for new items. New Document (the default, unchanged since 0.1) watches a workspace by document ID;
 * the events added in 0.3.0 remember the poll IDs they already reported.
 * Every poll sends one request per endpoint and never resends after HTTP 429.
 */
export class PaperOfficeAiTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PaperOffice AI Trigger',
		name: 'paperOfficeAiTrigger',
		icon: { light: 'file:paperofficeai.svg', dark: 'file:paperofficeai.dark.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["event"] || "newDocument"}}',
		description:
			'Starts the workflow on new documents, mail receipts, imports, invoices, compliance documents, tickets, contacts, overdue invoices, document changes, form submissions or bookings',
		defaults: { name: 'PaperOffice AI Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'paperOfficeAiApi', required: true }],
		properties: [
			{
				displayName: 'No specific plan is required. Choose a poll interval that fits how often documents arrive.',
				name: 'paidNotice',
				type: 'notice',
				default: '',
			},
			triggerEventProperty,
			triggerCreditNotice,
			{
				displayName: 'Workspace Name or ID',
				name: 'workspaceId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getWorkspaces' },
				required: true,
				default: '',
				description: 'The workspace to watch. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: { show: { event: triggerWorkspaceEvents } },
			},
			{
				displayName: 'Max Documents per Poll',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { event: [NEW_DOCUMENT] } },
			},
			{
				displayName: 'Max Items per Poll',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { hide: { event: [NEW_DOCUMENT] } },
			},
			...triggerEventFields,
		],
	};

	methods = {
		loadOptions: { getWorkspaces, getComplianceServices, getMeetingTypes },
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event', NEW_DOCUMENT) as string;
		const spec = findEvent(event);
		if (spec) return pollEvent.call(this, spec);
		const workspaceId = this.getNodeParameter('workspaceId') as number;
		const limit = this.getNodeParameter('limit') as number;
		const state = this.getWorkflowStaticData('node');
		const res = await apiRequest.call(this, 'POST', '/documents/documents-list', {
			body: { workspace_id: workspaceId, limit: 100, sort: 'created_datetime', order: 'DESC', flatten_folders: 1, page: 1 },
			retry429: false,
		});
		const docs = ((res.body.documents || []) as IDataObject[]).filter((d) => d && d.pofid && !d._is_folder_row);
		const maxId = docs.reduce((m, d) => Math.max(m, Number(d.documents_id) || 0), 0);
		const key = 'lastId_' + workspaceId;
		const lastId = Number(state[key] || 0);

		if (this.getMode() === 'manual') {
			// Test run: show the newest document so the user can map its fields
			return docs.length ? [[{ json: withoutBilling(docs[0]) }]] : null;
		}
		if (!lastId) {
			// First poll after activation: remember the newest document, report nothing old
			state[key] = maxId;
			return null;
		}
		const fresh = docs.filter((d) => Number(d.documents_id) > lastId).slice(0, limit);
		if (maxId > lastId) state[key] = maxId;
		if (!fresh.length) return null;
		return [fresh.reverse().map((d) => ({ json: withoutBilling(d) }))];
	}
}

/** One poll of an event added in 0.3.0: one request, then only the items not reported before. */
async function pollEvent(this: IPollFunctions, spec: TriggerEvent): Promise<INodeExecutionData[][] | null> {
	const filters = this.getNodeParameter('filters', {}) as IDataObject;
	const input = collectInput(spec.fields, (name, fallback) => this.getNodeParameter(name, fallback), filters);
	const limit = this.getNodeParameter('limit', 50) as number;
	const request = spec.request(input);
	const res = await apiRequest.call(this, request.method, request.path, {
		qs: request.qs,
		body: request.body,
		retry429: false,
		successFalse: true,
	});
	const items = spec.items(res.body, input);
	if (this.getMode() === 'manual') {
		// Test run: show the newest item so the user can map its fields
		return items.length ? [[{ json: plain(items[0]) }]] : null;
	}
	const state = this.getWorkflowStaticData('node');
	const key = seenKey(spec.value, input);
	const result = pickFresh(items, state[key] as string[] | undefined, limit);
	state[key] = result.seen;
	if (!result.fresh.length) return null;
	return [result.fresh.map((item) => ({ json: plain(item) }))];
}
