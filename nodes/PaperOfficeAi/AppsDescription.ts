/**
 * n8n properties for the apps added in 0.3.0, generated from the specs in apps.ts,
 * so field names, help texts and request builders cannot drift apart.
 */
import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import type { AppField, AppOperation } from './apps';
import { APP_OPERATIONS, APP_RESOURCES, TRIGGER_EVENTS, isTopField, paramName } from './apps';

const EXPRESSION = '<a href="https://docs.n8n.io/code/expressions/">expression</a>';

/** n8n style: one sentence without a final period, several sentences with one. */
export function describe(help: string): string {
	const text = help.trim();
	const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
	return sentences.length <= 1 ? text.replace(/\.$/, '') : text;
}

function byName<T extends { name: string }>(list: T[]): T[] {
	return [...list].sort((a, b) => a.name.localeCompare(b.name));
}

function byDisplayName(list: INodeProperties[]): INodeProperties[] {
	return [...list].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

type Show = Record<string, string[]>;

/** One field as an n8n property (top-level when show is set, collection option otherwise). */
export function fieldProperty(field: AppField, show?: Show): INodeProperties {
	const base = {
		displayName: field.label,
		name: paramName(field),
		...(show ? { displayOptions: { show: { ...show, ...(field.showIf || {}) } } } : {}),
		...(show && field.required ? { required: true } : {}),
	};
	const help = describe(field.help);
	switch (field.kind) {
		case 'text':
			return { ...base, type: 'string', typeOptions: { rows: 4 }, default: '', description: help };
		case 'number':
			return {
				...base,
				type: 'number',
				...(field.min !== undefined || field.max !== undefined
					? { typeOptions: { ...(field.min !== undefined ? { minValue: field.min } : {}), ...(field.max !== undefined ? { maxValue: field.max } : {}) } }
					: {}),
				default: field.default ?? 0,
				description: help,
			};
		case 'options':
			return {
				...base,
				type: 'options',
				options: byName((field.choices || []).map(([value, name]) => ({ name, value }))),
				default: field.default ?? (field.choices || [])[0]?.[0] ?? '',
				description: help,
			};
		case 'dateTime':
			return { ...base, type: 'dateTime', default: '', description: help };
		case 'json':
			return { ...base, type: 'json', default: '[]', description: help };
		case 'form':
			// No dropdown: loading the form list would bill credits as soon as the field is shown (30, 02.12.).
			return { ...base, type: 'string', default: '', description: help };
		case 'workspace':
			return {
				...base,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getWorkspaces' },
				default: '',
				description: field.help.trim() + ' Choose from the list, or specify an ID using an ' + EXPRESSION + '.',
			};
		case 'meetingType':
			return {
				...base,
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getMeetingTypes' },
				default: '',
				description: field.help.trim() + ' Choose from the list, or specify an ID using an ' + EXPRESSION + '.',
			};
		case 'services':
			return {
				...base,
				type: 'multiOptions',
				typeOptions: { loadOptionsMethod: 'getComplianceServices' },
				default: [],
				description: field.help.trim() + ' Choose from the list, or specify IDs using an ' + EXPRESSION + '.',
			};
		case 'answers':
			return {
				...base,
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Answer',
				default: {},
				description: help,
				options: [
					{
						displayName: 'Answer',
						name: 'answer',
						values: [
							{ displayName: 'Field Key', name: 'key', type: 'string', default: '', description: 'The key of the form field' },
							{ displayName: 'Value', name: 'value', type: 'string', default: '', description: 'The answer for this field' },
						],
					},
				],
			};
		default:
			return { ...base, type: 'string', default: field.default ?? '', description: help };
	}
}

function operationProperty(resource: string, ops: AppOperation[]): INodeProperties {
	const options: INodePropertyOptions[] = byName(
		ops.map((o) => ({ name: o.name, value: o.value, description: o.description, action: o.action })),
	);
	const first = ops[0].value;
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options,
		default: first,
	};
}

function operationFields(op: AppOperation): INodeProperties[] {
	const show: Show = { resource: [op.resource], operation: [op.value] };
	const props = op.fields.filter(isTopField).map((f) => fieldProperty(f, show));
	if (op.pdf) {
		props.push({
			displayName: 'Put Output File in Field',
			name: 'outputBinaryPropertyName',
			type: 'string',
			required: true,
			default: 'data',
			hint: 'The name of the output binary field to put the PDF in',
			displayOptions: { show },
		});
	}
	const rest = op.fields.filter((f) => !isTopField(f));
	if (rest.length) {
		const update = op.collection === 'updateFields';
		props.push({
			displayName: update ? 'Update Fields' : 'Additional Fields',
			name: update ? 'updateFields' : 'additionalFields',
			type: 'collection',
			placeholder: 'Add Field',
			default: {},
			displayOptions: { show },
			options: byDisplayName(rest.map((f) => fieldProperty(f))),
		});
	}
	return props;
}

export const appResourceOptions: INodePropertyOptions[] = APP_RESOURCES.map((r) => ({ name: r.name, value: r.value }));

export const appNotices: INodeProperties[] = [
	...APP_RESOURCES.filter((r) => r.notice).map((r) => ({
		displayName: r.notice as string,
		name: r.value + 'Notice',
		type: 'notice' as const,
		default: '',
		displayOptions: { show: { resource: [r.value] } },
	})),
	{
		displayName: 'Helpdesk calls use no credits. While the helpdesk is in maintenance, PaperOffice AI answers with HTTP 503; try again later.',
		name: 'helpdeskNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['helpdesk'] } },
	},
	{
		displayName: 'Each DPA or TOM document and each read call uses PaperOffice AI credits.',
		name: 'complianceNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['compliance'] } },
	},
	{
		displayName: 'Form calls use PaperOffice AI credits, except Submit.',
		name: 'formNotice',
		type: 'notice',
		default: '',
		displayOptions: { show: { resource: ['form'] } },
	},
];

export const appOperationProperties: INodeProperties[] = APP_RESOURCES.map((r) =>
	operationProperty(
		r.value,
		APP_OPERATIONS.filter((o) => o.resource === r.value),
	),
);

export const appFields: INodeProperties[] = APP_OPERATIONS.flatMap(operationFields);

// ── Trigger ──

export const NEW_DOCUMENT = 'newDocument';

export const triggerEventProperty: INodeProperties = {
	displayName: 'Event',
	name: 'event',
	type: 'options',
	noDataExpression: true,
	options: byName([
		{ name: 'New Document', value: NEW_DOCUMENT, description: 'Triggers when a new document arrives in a workspace' },
		...TRIGGER_EVENTS.map((e) => ({ name: e.name, value: e.value, description: e.description })),
	]),
	default: NEW_DOCUMENT,
};

/** Events that use the existing Workspace field (required workspace). */
export const triggerWorkspaceEvents: string[] = [
	NEW_DOCUMENT,
	...TRIGGER_EVENTS.filter((e) => e.fields.some((f) => f.kind === 'workspace' && f.required)).map((e) => e.value),
];

export const triggerCreditNotice: INodeProperties = {
	displayName: 'Each poll of this event uses PaperOffice AI credits, except the helpdesk events',
	name: 'creditNotice',
	type: 'notice',
	default: '',
	displayOptions: { hide: { event: [NEW_DOCUMENT, 'newTicket', 'updatedTicket'] } },
};

export const triggerEventFields: INodeProperties[] = TRIGGER_EVENTS.flatMap((e) => {
	const show: Show = { event: [e.value] };
	const props = e.fields
		.filter((f) => isTopField(f) && !(f.kind === 'workspace' && f.required))
		.map((f) => fieldProperty(f, show));
	const rest = e.fields.filter((f) => !isTopField(f));
	if (rest.length) {
		props.push({
			displayName: 'Filters',
			name: 'filters',
			type: 'collection',
			placeholder: 'Add Filter',
			default: {},
			displayOptions: { show },
			options: byDisplayName(rest.map((f) => fieldProperty(f))),
		});
	}
	return props;
});
