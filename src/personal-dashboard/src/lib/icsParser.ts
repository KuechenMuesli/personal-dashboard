import ICAL from 'ical.js';

export interface ParsedCalendarEvent {
	id: string;
	uid: string;
	title: string;
	description?: string;
	start: Date;
	end: Date;
	location?: string;
	meetingUrl?: string;
}

export interface ParseIcsOptions {
	windowStart?: Date;
	windowEnd?: Date;
}

const MAX_RECURRENCE_ITERATIONS = 5000;

function isCancelled(event: ICAL.Event): boolean {
	const status = event.component.getFirstPropertyValue('status');
	return typeof status === 'string' && status.toUpperCase() === 'CANCELLED';
}

const MEETING_URL_PATTERNS: readonly RegExp[] = [
	/https:\/\/meet\.google\.com\/[a-z0-9-]+(?:\?[^\s<>)"']*)?/i,
	/https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/[^\s<>)"']+/i,
	/https:\/\/(?:[a-z0-9-]+\.)?zoom\.us\/(?:j|my|w)\/[^\s<>)"']+/i,
	/https:\/\/[a-z0-9-]+\.webex\.com\/(?:meet|join)\/[^\s<>)"']+/i,
	/https:\/\/meet\.jit\.si\/[^\s<>)"']+/i
];

function sanitizeHttpsUrl(raw: string): string | undefined {
	const cleaned = raw.trim().replace(/[.,;)>\]"']+$/, '');
	try {
		const parsed = new URL(cleaned);
		return parsed.protocol === 'https:' ? parsed.toString() : undefined;
	} catch {
		return undefined;
	}
}

export function extractMeetingUrl(sources: Array<string | null | undefined>): string | undefined {
	for (const source of sources) {
		if (!source) continue;
		for (const pattern of MEETING_URL_PATTERNS) {
			const match = pattern.exec(source);
			if (match) {
				const valid = sanitizeHttpsUrl(match[0]);
				if (valid) return valid;
			}
		}
	}
	return undefined;
}

/**
 * Entfernt den automatisch von Google Calendar angehaengten Meet-Einwahlblock,
 * laesst aber eigene Notizen/Agenda oberhalb davon vollstaendig stehen.
 */
export function stripMeetingBoilerplate(description: string | null | undefined): string | undefined {
	if (!description) return undefined;

	let text = description;

	// Standard-Trennlinie von Google Calendar (-::~:~::~...::~:~::-)
	text = text.replace(/-::~:~::[\s\S]*?::~:~::-/g, '');

	// Deutscher / Englischer Google-Meet-Einwahlblock inkl. Telefonnummer & PIN
	text = text.replace(
		/(?:^|\n)\s*(?:Über Google Meet teilnehmen|Join with Google Meet|Join Google Meet)\s*:?[\s\S]*$/i,
		''
	);

	const trimmed = text.trim();
	return trimmed || undefined;
}

function getConferenceProperty(event: ICAL.Event): string | undefined {
	for (const prop of ['x-google-conference', 'conference']) {
		const val = event.component.getFirstPropertyValue(prop);
		if (typeof val === 'string' && val.trim()) return val.trim();
	}
	return undefined;
}

function makeEventRecord(
	uid: string,
	item: ICAL.Event,
	start: Date,
	end: Date
): ParsedCalendarEvent {
	const title = item.summary || '';
	const keyBase = uid || title;
	const meetingUrl = extractMeetingUrl([
		getConferenceProperty(item),
		item.location,
		item.description
	]);
	const description = meetingUrl
		? stripMeetingBoilerplate(item.description)
		: item.description?.trim() || undefined;

	return {
		id: `${keyBase}::${start.getTime()}::${end.getTime()}`,
		uid,
		title,
		description,
		location: item.location || undefined,
		meetingUrl,
		start,
		end
	};
}

/**
 * Parst einen iCalendar-Feed (z. B. Google Calendar Privat-ICS) ohne Duplikate:
 * - registriert VTIMEZONE-Definitionen vor der Auswertung
 * - ordnet RECURRENCE-ID-Ausnahmen ihren Master-Serien zu statt sie doppelt auszugeben
 * - filtert abgesagte Termine (STATUS:CANCELLED) aus
 * - dedupliziert identische Instanzen ueber UID + Zeitfenster
 */
export function parseICS(icsData: string, options: ParseIcsOptions = {}): ParsedCalendarEvent[] {
	const events: ParsedCalendarEvent[] = [];
	const seen = new Set<string>();

	const now = new Date();
	const windowStart =
		options.windowStart ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	const windowEnd =
		options.windowEnd ?? new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());

	function pushUnique(record: ParsedCalendarEvent) {
		if (record.end < windowStart || record.start > windowEnd) return;
		const dedupKey = `${record.uid || record.title}::${record.start.getTime()}::${record.end.getTime()}`;
		if (seen.has(dedupKey)) return;
		seen.add(dedupKey);
		events.push(record);
	}

	try {
		const jcalData = ICAL.parse(icsData);
		const comp = new ICAL.Component(jcalData);

		for (const vtz of comp.getAllSubcomponents('vtimezone')) {
			const tzid = vtz.getFirstPropertyValue('tzid');
			if (typeof tzid === 'string' && tzid && !ICAL.TimezoneService.has(tzid)) {
				ICAL.TimezoneService.register(new ICAL.Timezone({ component: vtz, tzid }));
			}
		}

		const vevents = comp.getAllSubcomponents('vevent');
		const masters: ICAL.Event[] = [];
		const mastersByUid = new Map<string, ICAL.Event>();
		const exceptions: ICAL.Event[] = [];

		for (const vevent of vevents) {
			const ev = new ICAL.Event(vevent);
			if (!ev.startDate) continue;

			if (ev.isRecurrenceException()) {
				exceptions.push(ev);
			} else {
				masters.push(ev);
				if (ev.uid) mastersByUid.set(ev.uid, ev);
			}
		}

		// Ausnahmen an die jeweilige Serie haengen; Ausnahmen ohne Master (z. B.
		// Einzeleinladung zu einer fremden Serie) bleiben als eigenstaendige Termine erhalten.
		const orphanExceptions: ICAL.Event[] = [];
		const overriddenStartsByUid = new Map<string, Set<number>>();

		for (const ex of exceptions) {
			const master = ex.uid ? mastersByUid.get(ex.uid) : undefined;
			if (ex.uid && ex.recurrenceId) {
				const set = overriddenStartsByUid.get(ex.uid) ?? new Set<number>();
				set.add(ex.recurrenceId.toJSDate().getTime());
				overriddenStartsByUid.set(ex.uid, set);
			}

			if (master) {
				let attached = false;
				try {
					master.relateException(ex);
					attached = true;
				} catch {
					attached = false;
				}
				if (!attached) orphanExceptions.push(ex);
			} else {
				orphanExceptions.push(ex);
			}
		}

		for (const event of masters) {
			if (!event.startDate) continue;
			if (isCancelled(event)) continue;

			if (event.isRecurring()) {
				const expand = event.iterator();
				const overridden = event.uid ? overriddenStartsByUid.get(event.uid) : undefined;
				let next: ICAL.Time | null;
				let iterations = 0;

				while ((next = expand.next()) && iterations < MAX_RECURRENCE_ITERATIONS) {
					iterations += 1;
					const occDate = next.toJSDate();
					if (occDate > windowEnd) break;

					const details = event.getOccurrenceDetails(next);
					const item = details.item;

					if (
						item === event &&
						overridden?.has(occDate.getTime()) &&
						orphanExceptions.some((e) => e.uid === event.uid)
					) {
						continue;
					}

					if (isCancelled(item)) continue;

					const start = details.startDate.toJSDate();
					const end = details.endDate ? details.endDate.toJSDate() : start;
					pushUnique(makeEventRecord(event.uid || '', item, start, end));
				}
			} else {
				const start = event.startDate.toJSDate();
				const end = event.endDate ? event.endDate.toJSDate() : start;
				pushUnique(makeEventRecord(event.uid || '', event, start, end));
			}
		}

		for (const ex of orphanExceptions) {
			if (!ex.startDate || isCancelled(ex)) continue;
			const start = ex.startDate.toJSDate();
			const end = ex.endDate ? ex.endDate.toJSDate() : start;
			pushUnique(makeEventRecord(ex.uid || '', ex, start, end));
		}
	} catch (e) {
		console.error('Failed to parse ICS with ical.js', e);
	}

	return events;
}
