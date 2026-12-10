import type {
	HarvestCompanyProfile,
	HarvestRawTimeEntry,
	HarvestUserProfile
} from '$lib/harvestOvertime';

const PROXY_URL = '/api/proxy';
const HARVEST_API_BASE = 'https://api.harvestapp.com/v2';
const MAX_PAGES = 100;

export type HarvestErrorKind = 'auth' | 'forbidden' | 'rate' | 'generic';

export class HarvestClientError extends Error {
	readonly kind: HarvestErrorKind;
	readonly status: number | null;

	constructor(kind: HarvestErrorKind, status: number | null, message: string) {
		super(message);
		this.kind = kind;
		this.status = status;
		this.name = 'HarvestClientError';
	}
}

export interface HarvestCredentials {
	accountId: string;
	token: string;
}

export interface HarvestTaskAssignment {
	id: number;
	is_active: boolean;
	task: { id: number; name: string };
}

export interface HarvestProjectAssignment {
	id: number;
	is_active: boolean;
	project: { id: number; name: string; code?: string };
	client: { id: number; name: string };
	task_assignments: HarvestTaskAssignment[];
}

export interface CreateTimeEntryPayload {
	project_id: number;
	task_id: number;
	spent_date: string;
	notes?: string;
	hours?: number;
	started_time?: string;
	ended_time?: string;
}

export interface UpdateTimeEntryPayload {
	project_id?: number;
	task_id?: number;
	notes?: string;
	started_time?: string;
	ended_time?: string;
}

interface TimeEntriesPage {
	time_entries?: HarvestRawTimeEntry[];
	links?: { next?: string | null };
}

interface ProjectAssignmentsPage {
	project_assignments?: HarvestProjectAssignment[];
	links?: { next?: string | null };
}

async function harvestRequest<T>(
	url: string,
	creds: HarvestCredentials,
	options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
	const accountId = creds.accountId.trim();
	const token = creds.token.trim();
	if (!accountId || !token) {
		throw new HarvestClientError('auth', 401, 'Missing Harvest credentials');
	}

	const method = options.method ?? 'GET';
	const headers: Record<string, string> = {
		Authorization: `Bearer ${token}`,
		'Harvest-Account-Id': accountId,
		Accept: 'application/json'
	};
	let body: string | undefined;
	if (options.body !== undefined) {
		headers['Content-Type'] = 'application/json';
		body = JSON.stringify(options.body);
	}

	const res = await fetch(`${PROXY_URL}?target=${encodeURIComponent(url)}`, {
		method,
		headers,
		body,
		cache: 'no-store'
	});

	if (!res.ok) {
		let detail = '';
		try {
			const parsed = (await res.json()) as {
				error_description?: string;
				message?: string;
				error?: string;
			};
			detail = parsed.error_description || parsed.message || parsed.error || '';
		} catch {
			// Fehlertext ist optional
		}

		if (res.status === 401) {
			throw new HarvestClientError('auth', 401, detail || 'Unauthorized');
		}
		if (res.status === 403) {
			throw new HarvestClientError('forbidden', 403, detail || 'Forbidden');
		}
		if (res.status === 429) {
			throw new HarvestClientError('rate', 429, detail || 'Rate limited');
		}
		throw new HarvestClientError('generic', res.status, detail || `HTTP ${res.status}`);
	}

	if (res.status === 204 || method === 'DELETE') {
		return undefined as T;
	}

	return (await res.json()) as T;
}

export async function fetchHarvestProfile(
	creds: HarvestCredentials
): Promise<{ user: HarvestUserProfile; company: HarvestCompanyProfile }> {
	const [user, company] = await Promise.all([
		harvestRequest<HarvestUserProfile>(`${HARVEST_API_BASE}/users/me`, creds),
		harvestRequest<HarvestCompanyProfile>(`${HARVEST_API_BASE}/company`, creds)
	]);
	return { user, company };
}

export async function fetchHarvestTimeEntries(
	creds: HarvestCredentials,
	options: { userId?: number; fromDate: string; toDate: string }
): Promise<HarvestRawTimeEntry[]> {
	const params = new URLSearchParams({
		per_page: '2000',
		from: options.fromDate,
		to: options.toDate
	});
	if (options.userId != null) {
		params.set('user_id', String(options.userId));
	}

	let nextUrl: string | null = `${HARVEST_API_BASE}/time_entries?${params.toString()}`;
	const entries: HarvestRawTimeEntry[] = [];
	let page = 0;

	while (nextUrl && page < MAX_PAGES) {
		const payload: TimeEntriesPage = await harvestRequest<TimeEntriesPage>(nextUrl, creds);
		if (Array.isArray(payload.time_entries)) {
			entries.push(...payload.time_entries);
		}
		const candidate: string | null = payload.links?.next ?? null;
		// Nur Harvest-eigene Paginierungs-URLs verfolgen.
		nextUrl = candidate && candidate.startsWith('https://api.harvestapp.com/') ? candidate : null;
		page += 1;
	}

	return entries;
}

export async function fetchHarvestProjectAssignments(
	creds: HarvestCredentials
): Promise<HarvestProjectAssignment[]> {
	let nextUrl: string | null = `${HARVEST_API_BASE}/users/me/project_assignments?per_page=2000`;
	const assignments: HarvestProjectAssignment[] = [];
	let page = 0;

	while (nextUrl && page < MAX_PAGES) {
		const payload: ProjectAssignmentsPage = await harvestRequest<ProjectAssignmentsPage>(
			nextUrl,
			creds
		);
		if (Array.isArray(payload.project_assignments)) {
			for (const item of payload.project_assignments) {
				if (!item.is_active) continue;
				const activeTasks = (item.task_assignments || []).filter((t) => t.is_active && t.task);
				if (activeTasks.length === 0) continue;
				assignments.push({
					...item,
					task_assignments: activeTasks.sort((a, b) => a.task.name.localeCompare(b.task.name))
				});
			}
		}
		const candidate: string | null = payload.links?.next ?? null;
		nextUrl = candidate && candidate.startsWith('https://api.harvestapp.com/') ? candidate : null;
		page += 1;
	}

	return assignments.sort((a, b) => {
		const clientCmp = (a.client?.name || '').localeCompare(b.client?.name || '');
		if (clientCmp !== 0) return clientCmp;
		return (a.project?.name || '').localeCompare(b.project?.name || '');
	});
}

export async function createHarvestTimeEntry(
	creds: HarvestCredentials,
	payload: CreateTimeEntryPayload
): Promise<HarvestRawTimeEntry> {
	return harvestRequest<HarvestRawTimeEntry>(`${HARVEST_API_BASE}/time_entries`, creds, {
		method: 'POST',
		body: payload
	});
}

export async function updateHarvestTimeEntry(
	creds: HarvestCredentials,
	entryId: number,
	payload: UpdateTimeEntryPayload
): Promise<HarvestRawTimeEntry> {
	return harvestRequest<HarvestRawTimeEntry>(
		`${HARVEST_API_BASE}/time_entries/${entryId}`,
		creds,
		{ method: 'PATCH', body: payload }
	);
}

export async function stopHarvestTimeEntry(
	creds: HarvestCredentials,
	entryId: number
): Promise<HarvestRawTimeEntry> {
	return harvestRequest<HarvestRawTimeEntry>(
		`${HARVEST_API_BASE}/time_entries/${entryId}/stop`,
		creds,
		{ method: 'PATCH' }
	);
}

export async function restartHarvestTimeEntry(
	creds: HarvestCredentials,
	entryId: number
): Promise<HarvestRawTimeEntry> {
	return harvestRequest<HarvestRawTimeEntry>(
		`${HARVEST_API_BASE}/time_entries/${entryId}/restart`,
		creds,
		{ method: 'PATCH' }
	);
}

export async function deleteHarvestTimeEntry(
	creds: HarvestCredentials,
	entryId: number
): Promise<void> {
	await harvestRequest<void>(`${HARVEST_API_BASE}/time_entries/${entryId}`, creds, {
		method: 'DELETE'
	});
}
