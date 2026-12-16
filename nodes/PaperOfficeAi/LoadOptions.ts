/** Dropdown lists shared by the PaperOffice AI node and the poll trigger. */
import type { IDataObject, ILoadOptionsFunctions, INodePropertyOptions } from 'n8n-workflow';
import { servicesOf } from './apps';
import { meetingTypes } from './appointments';
import { apiRequest } from './GenericFunctions';
import { clean } from './shared';

export async function getWorkspaces(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const res = await apiRequest.call(this, 'GET', '/documents/workspaces-list', { qs: { take: 200 } });
	const list = (res.body.workspaces || res.body.data || []) as IDataObject[];
	return list
		.filter((w) => w && w.id !== undefined)
		.map((w) => ({ name: clean(w.name) || 'Workspace ' + clean(w.id), value: Number(w.id) }));
}

export async function getComplianceServices(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const res = await apiRequest.call(this, 'GET', '/compliance/services', { successFalse: true });
	return servicesOf(res.body);
}

/** Meeting types of the booking page (calendar_ai). The call uses no credits. */
export async function getMeetingTypes(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const res = await apiRequest.call(this, 'GET', '/calendar_ai/meeting_types_list', { successFalse: true });
	return meetingTypes(res.body).map((m) => ({
		name: (clean(m.name) || clean(m.id)) + ' (' + (clean(m.duration_minutes) || '30') + ' min)',
		value: clean(m.id),
	}));
}
