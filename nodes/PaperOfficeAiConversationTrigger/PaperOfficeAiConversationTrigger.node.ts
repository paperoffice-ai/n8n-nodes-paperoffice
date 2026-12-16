import { randomBytes } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { apiRequest } from '../PaperOfficeAi/GenericFunctions';
import { clean } from '../PaperOfficeAi/shared';
import { buildFilters, mapEvent, PLAN_MESSAGE, signatureOk, UNKNOWN_EVENT_MESSAGE } from './conversation';

/** Starts a workflow when a Conversation AI call or chat starts or ends (PaperOffice AI webhook, signed with a secret per subscription). */
export class PaperOfficeAiConversationTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PaperOffice AI Conversation Trigger',
		name: 'paperOfficeAiConversationTrigger',
		icon: { light: 'file:paperofficeai.svg', dark: 'file:paperofficeai.dark.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["event"] === "conversation.ended" ? "Conversation ended" : "New conversation"}}',
		description: 'Starts the workflow when a Conversation AI call or chat starts or ends',
		defaults: { name: 'PaperOffice AI Conversation Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'paperOfficeAiApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				options: [
					{ name: 'New Conversation', value: 'conversation.started', description: 'A call or chat with a Conversation AI agent starts' },
					{ name: 'Conversation Ended', value: 'conversation.ended', description: 'A call or chat ends, with outcome and duration' },
				],
				default: 'conversation.started',
			},
			{
				displayName: 'Agent IDs',
				name: 'agentIds',
				type: 'string',
				default: '',
				placeholder: 'pa_…',
				description: 'Only conversations of these agents. Copy the agent ID (pa_…) from Conversation AI; separate several IDs with commas. Leave empty for all agents.',
			},
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				options: [
					{ name: 'All Channels', value: '' },
					{ name: 'Phone', value: 'phone' },
					{ name: 'SMS', value: 'sms' },
					{ name: 'Web Chat', value: 'webchat' },
				],
				default: '',
				description: 'Only conversations on this channel',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (!data.subscriptionId) return false;
				const res = await apiRequest.call(this, 'GET', '/webhooks/list');
				const list = (res.body.subscriptions || res.body.data || []) as IDataObject[];
				// The list shows the URL masked, so the subscription is matched by its ID.
				const found = list.find((s) => Number(s.id) === Number(data.subscriptionId) && s.is_active !== false && s.is_active !== 0 && !s.deleted_at);
				if (!found) {
					delete data.subscriptionId;
					delete data.secret;
					return false;
				}
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const event = this.getNodeParameter('event') as string;
				let filters: IDataObject;
				try {
					filters = buildFilters(this.getNodeParameter('agentIds', ''), this.getNodeParameter('channel', ''));
				} catch (error) {
					throw new NodeOperationError(this.getNode(), (error as Error).message);
				}
				const secret = randomBytes(32).toString('hex');
				const body: IDataObject = {
					name: 'n8n: ' + (event === 'conversation.ended' ? 'Conversation ended' : 'New conversation'),
					url: this.getNodeWebhookUrl('default'),
					events: [event],
					secret,
					retry_policy: 'exponential',
				};
				if (Object.keys(filters).length) body.filters = filters;
				let res;
				try {
					res = await apiRequest.call(this, 'POST', '/webhooks/subscribe', { body });
				} catch (error) {
					const text = JSON.stringify((error as NodeApiError).cause ?? {}) + ' ' + (error as Error).message;
					if (text.includes('WEBHOOK_UNKNOWN_EVENT')) throw new NodeOperationError(this.getNode(), UNKNOWN_EVENT_MESSAGE);
					if ((error as NodeApiError).httpCode === '402') throw new NodeOperationError(this.getNode(), PLAN_MESSAGE);
					throw new NodeOperationError(this.getNode(), error as Error);
				}
				const id = Number(res.body.subscription_id || res.body.id || 0);
				if (!id) throw new NodeOperationError(this.getNode(), 'PaperOffice AI did not return a subscription ID.');
				const data = this.getWorkflowStaticData('node');
				data.subscriptionId = id;
				data.secret = typeof res.body.secret === 'string' && res.body.secret ? res.body.secret : secret;
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.subscriptionId) {
					try {
						await apiRequest.call(this, 'POST', '/webhooks/delete', { body: { subscription_id: Number(data.subscriptionId) } });
					} catch (error) {
						// 404: already removed in PaperOffice AI
						if ((error as NodeApiError).httpCode !== '404') return false;
					}
				}
				delete data.subscriptionId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject() as unknown as { rawBody?: Buffer };
		const data = this.getWorkflowStaticData('node');
		const header = this.getHeaderData()['x-paperoffice-signature'];
		if (!req.rawBody || !signatureOk(clean(data.secret), req.rawBody, header)) {
			const res = this.getResponseObject();
			res.status(401).json({ status: 'error', message: 'invalid signature' });
			return { noWebhookResponse: true };
		}
		const item = mapEvent(this.getBodyData(), this.getNodeParameter('event') as string);
		if (!item) return { webhookResponse: { status: 'ok' } };
		return { webhookResponse: { status: 'ok' }, workflowData: [[{ json: item }]] };
	}
}
