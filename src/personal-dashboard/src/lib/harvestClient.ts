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

interface TimeEntriesPage {
	time_entries?: HarvestRawTimeEntry[];
	links?: { next?: string | null };
}

async function harvestGet<T>(url: string, creds: HarvestCredentials): Promise<T> {
	const accountId = creds.accountId.trim();
	const token = creds.token.trim();
	if (!accountId || !token) {
		throw new HarvestClientError('auth', 401, 'Missing Harvest credentials');
	}

	const res = await fetch(`${PROXY_URL}?target=${encodeURIComponent(url)}`, {
		headers: {
			Authorization: `Bearer ${token}`,
			'Harvest-Account-Id': accountId,
			Accept: 'application/json'
		},
		cache: 'no-store'
	});

	if (!res.ok) {
		let detail = '';
		try {
			const body = (await res.json()) as {
				error_description?: string;
				message?: string;
				error?: string;
			};
			detail = body.error_description || body.message || body.error || '';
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

	return (await res.json()) as T;
}

export async function fetchHarvestProfile(
	creds: HarvestCredentials
): Promise<{ user: HarvestUserProfile; company: HarvestCompanyProfile }> {
	const [user, company] = await Promise.all([
		harvestGet<HarvestUserProfile>(`${HARVEST_API_BASE}/users/me`, creds),
		harvestGet<HarvestCompanyProfile>(`${HARVEST_API_BASE}/company`, creds)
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
		const payload: TimeEntriesPage = await harvestGet<TimeEntriesPage>(nextUrl, creds);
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
