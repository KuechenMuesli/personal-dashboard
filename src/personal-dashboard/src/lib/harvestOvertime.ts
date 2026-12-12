/**
 * Harvest Gleitzeit- und Ueberstundenberechnung.
 *
 * Rechnet durchgehend in ganzzahligen Minuten, weil Harvests 2-Nachkommastellen-
 * Stundenfeld (z. B. 2,83 fuer 2:50) ueber viele Eintraege wegrutscht.
 */

export type CapacitySource = 'api' | 'manual';
export type WeekdayMode = 'even' | 'custom';
export type EntryCategory = 'work' | 'comp_time' | 'credited_absence' | 'ignore';
export type RuleSetting = EntryCategory | 'default';
export type TimeFormat = 'hhmm' | 'decimal';
export type AbsenceType = 'vacation' | 'sick' | 'holiday' | 'comp_time' | 'custom';
export type DayOverrideType = AbsenceType | 'working';
export type DayStatus =
	| 'working'
	| 'weekend'
	| 'holiday'
	| 'half_holiday'
	| 'vacation'
	| 'sick'
	| 'comp_time'
	| 'custom';

export interface SchedulePeriod {
	effectiveFrom: string;
	weeklyHours: number;
	weekdayMode: WeekdayMode;
	workingDays: boolean[];
	customWeekdayHours: number[];
}

export interface CustomHoliday {
	date: string;
	name: string;
	factor: number;
}

export interface AbsenceEntry {
	id: string;
	from: string;
	to: string;
	type: AbsenceType;
	note: string;
	targetHours?: number | null;
}

export interface DayOverride {
	type: DayOverrideType;
	targetHours?: number | null;
	note?: string;
}

export interface ClassificationRules {
	projects: Record<string, EntryCategory>;
	tasks: Record<string, EntryCategory>;
	projectTasks: Record<string, EntryCategory>;
}

export interface HarvestSettings {
	capacitySource: CapacitySource;
	manualWeeklyHours: number;
	weekdayMode: WeekdayMode;
	workingDays: boolean[];
	customWeekdayHours: number[];
	schedulePeriods: SchedulePeriod[];
	startDate: string;
	initialBalance: number;
	includeToday: boolean;
	includeRunningTimers: boolean;
	holidayRegion: string;
	customHolidays: CustomHoliday[];
	absences: AbsenceEntry[];
	dayOverrides: Record<string, DayOverride>;
	rules: ClassificationRules;
	timeFormat: TimeFormat;
	plannedBreakMinutes: number;
}

export interface HarvestUserProfile {
	id?: number;
	first_name?: string;
	last_name?: string;
	email?: string;
	weekly_capacity?: number;
}

export interface HarvestCompanyProfile {
	name?: string;
	weekly_capacity?: number;
	wants_timestamp_timers?: boolean;
	clock?: '12h' | '24h';
}

export interface HarvestRawTimeEntry {
	id?: number;
	spent_date?: string;
	hours?: number;
	started_time?: string | null;
	ended_time?: string | null;
	timer_started_at?: string | null;
	is_running?: boolean;
	billable?: boolean;
	notes?: string | null;
	client?: { id?: number | string; name?: string } | null;
	project?: { id?: number | string; name?: string; code?: string } | null;
	task?: { id?: number | string; name?: string } | null;
}

export interface NormalizedEntry {
	id: number | undefined;
	spentDate: string;
	minutes: number;
	projectId: string;
	projectName: string;
	projectCode: string;
	taskId: string;
	taskName: string;
	notes: string;
	isRunning: boolean;
	category: EntryCategory;
}

export interface DaySummary {
	date: string;
	weekday: number;
	isoYear: number;
	isoWeek: number;
	status: DayStatus;
	note: string;
	isFuture: boolean;
	isToday: boolean;
	baseTargetMinutes: number;
	scheduledTargetMinutes: number;
	targetMinutes: number;
	workMinutes: number;
	creditedMinutes: number;
	actualMinutes: number;
	compTimeMinutes: number;
	ignoredMinutes: number;
	deltaMinutes: number;
	cumulativeBalanceMinutes: number;
	isUnloggedWorkday: boolean;
	entries: NormalizedEntry[];
}

export interface WeekSummary {
	weekKey: string;
	isoYear: number;
	isoWeek: number;
	fromDate: string;
	toDate: string;
	targetMinutes: number;
	workMinutes: number;
	creditedMinutes: number;
	actualMinutes: number;
	compTimeMinutes: number;
	deltaMinutes: number;
	endBalanceMinutes: number;
	unloggedWorkdays: number;
	days: DaySummary[];
}

export interface CatalogItem {
	id: string;
	name: string;
	code?: string;
	rule: RuleSetting;
	minutes: number;
	entries: number;
}

export interface OvertimeSummary {
	currentBalanceMinutes: number;
	currentBalance: number;
	initialBalanceMinutes: number;
	equivalentDaysOff: number;
	avgDailyMinutes: number;
	activeWeeklyMinutes: number;
	apiWeeklyMinutes: number | null;
	startDate: string;
	maxCalcDate: string;
	periodTargetMinutes: number;
	periodWorkMinutes: number;
	periodCreditedMinutes: number;
	periodActualMinutes: number;
	periodCompTimeMinutes: number;
	periodDeltaMinutes: number;
	periodVacationDays: number;
	periodSickDays: number;
	periodHolidayDays: number;
	unloggedWorkdays: number;
	todayIso: string;
	todayActualMinutes: number;
	todayTargetMinutes: number;
	todayDeltaMinutes: number;
	hasRunningTimer: boolean;
	currentWeek: {
		weekKey: string;
		isoWeek: number;
		targetMinutes: number;
		actualMinutes: number;
		compTimeMinutes: number;
		deltaMinutes: number;
	} | null;
}

export interface OvertimeResult {
	summary: OvertimeSummary;
	days: DaySummary[];
	weeks: WeekSummary[];
	catalog: {
		projects: CatalogItem[];
		tasks: CatalogItem[];
	};
}

export const DEFAULT_WORKING_DAYS: readonly boolean[] = [true, true, true, true, true, false, false];
export const DEFAULT_CUSTOM_HOURS: readonly number[] = [8, 8, 8, 8, 8, 0, 0];

export const HOLIDAY_REGIONS: ReadonlyArray<{ code: string; labelDe: string; labelEn: string }> = [
	{ code: 'NONE', labelDe: 'Keine automatischen Feiertage', labelEn: 'No automatic holidays' },
	{ code: 'DE-ALL', labelDe: 'Deutschland (bundeseinheitlich)', labelEn: 'Germany (nationwide)' },
	{ code: 'DE-BW', labelDe: 'DE – Baden-Württemberg', labelEn: 'DE – Baden-Württemberg' },
	{ code: 'DE-BY', labelDe: 'DE – Bayern', labelEn: 'DE – Bavaria' },
	{ code: 'DE-BE', labelDe: 'DE – Berlin', labelEn: 'DE – Berlin' },
	{ code: 'DE-BB', labelDe: 'DE – Brandenburg', labelEn: 'DE – Brandenburg' },
	{ code: 'DE-HB', labelDe: 'DE – Bremen', labelEn: 'DE – Bremen' },
	{ code: 'DE-HH', labelDe: 'DE – Hamburg', labelEn: 'DE – Hamburg' },
	{ code: 'DE-HE', labelDe: 'DE – Hessen', labelEn: 'DE – Hesse' },
	{ code: 'DE-MV', labelDe: 'DE – Mecklenburg-Vorpommern', labelEn: 'DE – Mecklenburg-Vorpommern' },
	{ code: 'DE-NI', labelDe: 'DE – Niedersachsen', labelEn: 'DE – Lower Saxony' },
	{ code: 'DE-NW', labelDe: 'DE – Nordrhein-Westfalen', labelEn: 'DE – North Rhine-Westphalia' },
	{ code: 'DE-RP', labelDe: 'DE – Rheinland-Pfalz', labelEn: 'DE – Rhineland-Palatinate' },
	{ code: 'DE-SL', labelDe: 'DE – Saarland', labelEn: 'DE – Saarland' },
	{ code: 'DE-SN', labelDe: 'DE – Sachsen', labelEn: 'DE – Saxony' },
	{ code: 'DE-ST', labelDe: 'DE – Sachsen-Anhalt', labelEn: 'DE – Saxony-Anhalt' },
	{ code: 'DE-SH', labelDe: 'DE – Schleswig-Holstein', labelEn: 'DE – Schleswig-Holstein' },
	{ code: 'DE-TH', labelDe: 'DE – Thüringen', labelEn: 'DE – Thuringia' },
	{ code: 'AT', labelDe: 'Österreich (bundesweit)', labelEn: 'Austria (nationwide)' },
	{ code: 'CH', labelDe: 'Schweiz (national)', labelEn: 'Switzerland (national)' }
];

const COMP_TIME_KEYWORDS = [
	'überstunden',
	'ueberstunden',
	'zeitausgleich',
	'freizeit',
	'gleitzeit',
	'abbau',
	'comp time',
	'overtime'
];

export function localTodayIso(now: Date = new Date()): string {
	const y = now.getFullYear();
	const m = String(now.getMonth() + 1).padStart(2, '0');
	const d = String(now.getDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

export function createDefaultSettings(now: Date = new Date()): HarvestSettings {
	return {
		capacitySource: 'api',
		manualWeeklyHours: 40,
		weekdayMode: 'even',
		workingDays: [...DEFAULT_WORKING_DAYS],
		customWeekdayHours: [...DEFAULT_CUSTOM_HOURS],
		schedulePeriods: [],
		startDate: `${now.getFullYear()}-01-01`,
		initialBalance: 0,
		includeToday: false,
		includeRunningTimers: true,
		holidayRegion: 'DE-NW',
		customHolidays: [],
		absences: [],
		dayOverrides: {},
		rules: {
			projects: {},
			tasks: {},
			projectTasks: {}
		},
		timeFormat: 'hhmm',
		plannedBreakMinutes: 30
	};
}

export function normalizeSettings(raw: Partial<HarvestSettings> | null | undefined): HarvestSettings {
	const base = createDefaultSettings();
	if (!raw || typeof raw !== 'object') return base;

	return {
		capacitySource: raw.capacitySource === 'manual' ? 'manual' : 'api',
		manualWeeklyHours:
			typeof raw.manualWeeklyHours === 'number' && Number.isFinite(raw.manualWeeklyHours) && raw.manualWeeklyHours >= 0
				? raw.manualWeeklyHours
				: base.manualWeeklyHours,
		weekdayMode: raw.weekdayMode === 'custom' ? 'custom' : 'even',
		workingDays:
			Array.isArray(raw.workingDays) && raw.workingDays.length === 7
				? raw.workingDays.map(Boolean)
				: base.workingDays,
		customWeekdayHours:
			Array.isArray(raw.customWeekdayHours) && raw.customWeekdayHours.length === 7
				? raw.customWeekdayHours.map((v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0))
				: base.customWeekdayHours,
		schedulePeriods: Array.isArray(raw.schedulePeriods) ? raw.schedulePeriods : [],
		startDate: typeof raw.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)
			? raw.startDate
			: base.startDate,
		initialBalance:
			typeof raw.initialBalance === 'number' && Number.isFinite(raw.initialBalance)
				? raw.initialBalance
				: 0,
		includeToday: typeof raw.includeToday === 'boolean' ? raw.includeToday : base.includeToday,
		includeRunningTimers:
			typeof raw.includeRunningTimers === 'boolean'
				? raw.includeRunningTimers
				: base.includeRunningTimers,
		holidayRegion: typeof raw.holidayRegion === 'string' ? raw.holidayRegion : base.holidayRegion,
		customHolidays: Array.isArray(raw.customHolidays) ? raw.customHolidays : [],
		absences: Array.isArray(raw.absences) ? raw.absences : [],
		dayOverrides: raw.dayOverrides && typeof raw.dayOverrides === 'object' ? raw.dayOverrides : {},
		rules: {
			projects: raw.rules?.projects && typeof raw.rules.projects === 'object' ? { ...raw.rules.projects } : {},
			tasks: raw.rules?.tasks && typeof raw.rules.tasks === 'object' ? { ...raw.rules.tasks } : {},
			projectTasks:
				raw.rules?.projectTasks && typeof raw.rules.projectTasks === 'object'
					? { ...raw.rules.projectTasks }
					: {}
		},
		timeFormat: raw.timeFormat === 'decimal' ? 'decimal' : 'hhmm',
		plannedBreakMinutes:
			typeof raw.plannedBreakMinutes === 'number' && Number.isFinite(raw.plannedBreakMinutes)
				? Math.max(0, Math.min(480, Math.round(raw.plannedBreakMinutes)))
				: base.plannedBreakMinutes
	};
}

function parseIsoUtc(iso: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
	if (!m) return null;
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);
	const dt = new Date(Date.UTC(year, month - 1, day));
	if (
		dt.getUTCFullYear() !== year ||
		dt.getUTCMonth() !== month - 1 ||
		dt.getUTCDate() !== day
	) {
		return null;
	}
	return dt;
}

function formatIsoUtc(dt: Date): string {
	const y = dt.getUTCFullYear();
	const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
	const d = String(dt.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

function addDaysUtc(dt: Date, days: number): Date {
	return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + days));
}

function weekdayMondayZero(dt: Date): number {
	return (dt.getUTCDay() + 6) % 7;
}

function getIsoWeek(dt: Date): { isoYear: number; isoWeek: number } {
	const tmp = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
	const dayNum = tmp.getUTCDay() || 7;
	tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
	const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
	const weekNo = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
	return { isoYear: tmp.getUTCFullYear(), isoWeek: weekNo };
}

function parseClockMinutes(timeStr: string | null | undefined): number | null {
	if (!timeStr) return null;
	let raw = String(timeStr).trim().toLowerCase();
	if (!raw) return null;

	let ampm: 'am' | 'pm' | null = null;
	if (raw.endsWith('am') || raw.endsWith('pm')) {
		ampm = raw.slice(-2) as 'am' | 'pm';
		raw = raw.slice(0, -2).trim();
	}

	const colonIdx = raw.indexOf(':');
	if (colonIdx === -1) return null;

	const hoursRaw = Number(raw.slice(0, colonIdx));
	const minutes = Number(raw.slice(colonIdx + 1));
	if (!Number.isInteger(hoursRaw) || !Number.isInteger(minutes)) return null;
	if (minutes < 0 || minutes >= 60) return null;

	let hours = hoursRaw;
	if (ampm === 'am') {
		if (hours === 12) hours = 0;
	} else if (ampm === 'pm') {
		if (hours !== 12) hours += 12;
	}

	if (hours < 0 || hours > 24) return null;
	return hours * 60 + minutes;
}

export function entryDurationMinutes(entry: HarvestRawTimeEntry): number {
	const hoursVal = Number(entry.hours ?? 0);
	if (!entry.is_running) {
		const startM = parseClockMinutes(entry.started_time);
		const endM = parseClockMinutes(entry.ended_time);
		if (startM !== null && endM !== null) {
			let diff = endM - startM;
			if (diff < 0) diff += 24 * 60;
			// Zeitstempel nur nutzen, wenn sie mit Harvests gerundetem Stundenfeld vereinbar sind.
			if (Math.abs(diff / 60 - hoursVal) <= 0.02) {
				return diff;
			}
		}
	}
	return Math.round(hoursVal * 60);
}

export function easterSunday(year: number): Date {
	const a = year % 19;
	const b = Math.floor(year / 100);
	const c = year % 100;
	const d = Math.floor(b / 4);
	const e = b % 4;
	const f = Math.floor((b + 8) / 25);
	const g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30;
	const i = Math.floor(c / 4);
	const k = c % 4;
	const l = (32 + 2 * e + 2 * i - h - k) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return new Date(Date.UTC(year, month - 1, day));
}

export function getPublicHolidays(year: number, region: string): Record<string, string> {
	if (!region || region === 'NONE') return {};

	const easter = easterSunday(year);
	const holidays: Record<string, string> = {};
	const add = (dt: Date, name: string) => {
		holidays[formatIsoUtc(dt)] = name;
	};
	const d = (month: number, day: number) => new Date(Date.UTC(year, month - 1, day));

	if (region.startsWith('DE')) {
		const state = region.includes('-') ? region.split('-', 2)[1] : 'ALL';
		add(d(1, 1), 'Neujahr');
		add(addDaysUtc(easter, -2), 'Karfreitag');
		add(addDaysUtc(easter, 1), 'Ostermontag');
		add(d(5, 1), 'Tag der Arbeit');
		add(addDaysUtc(easter, 39), 'Christi Himmelfahrt');
		add(addDaysUtc(easter, 50), 'Pfingstmontag');
		add(d(10, 3), 'Tag der Deutschen Einheit');
		add(d(12, 25), '1. Weihnachtstag');
		add(d(12, 26), '2. Weihnachtstag');

		if (state === 'BW' || state === 'BY' || state === 'ST') {
			add(d(1, 6), 'Heilige Drei Könige');
		}
		if (state === 'BE' || (state === 'MV' && year >= 2023)) {
			add(d(3, 8), 'Internationaler Frauentag');
		}
		if (state === 'BB') {
			add(easter, 'Ostersonntag');
			add(addDaysUtc(easter, 49), 'Pfingstsonntag');
		}
		if (['BW', 'BY', 'HE', 'NW', 'RP', 'SL'].includes(state)) {
			add(addDaysUtc(easter, 60), 'Fronleichnam');
		}
		if (state === 'SL') {
			add(d(8, 15), 'Mariä Himmelfahrt');
		}
		if (state === 'TH' && year >= 2019) {
			add(d(9, 20), 'Weltkindertag');
		}
		if (['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH'].includes(state)) {
			add(d(10, 31), 'Reformationstag');
		}
		if (['BW', 'BY', 'NW', 'RP', 'SL'].includes(state)) {
			add(d(11, 1), 'Allerheiligen');
		}
		if (state === 'SN') {
			const nov22 = d(11, 22);
			const daysBack = (weekdayMondayZero(nov22) - 2 + 7) % 7;
			add(addDaysUtc(nov22, -daysBack), 'Buß- und Bettag');
		}
	} else if (region === 'AT') {
		add(d(1, 1), 'Neujahr');
		add(d(1, 6), 'Heilige Drei Könige');
		add(addDaysUtc(easter, 1), 'Ostermontag');
		add(d(5, 1), 'Staatsfeiertag');
		add(addDaysUtc(easter, 39), 'Christi Himmelfahrt');
		add(addDaysUtc(easter, 50), 'Pfingstmontag');
		add(addDaysUtc(easter, 60), 'Fronleichnam');
		add(d(8, 15), 'Mariä Himmelfahrt');
		add(d(10, 26), 'Nationalfeiertag');
		add(d(11, 1), 'Allerheiligen');
		add(d(12, 8), 'Mariä Empfängnis');
		add(d(12, 25), 'Christtag');
		add(d(12, 26), 'Stefanitag');
	} else if (region === 'CH') {
		add(d(1, 1), 'Neujahr');
		add(addDaysUtc(easter, -2), 'Karfreitag');
		add(addDaysUtc(easter, 1), 'Ostermontag');
		add(addDaysUtc(easter, 39), 'Auffahrt');
		add(addDaysUtc(easter, 50), 'Pfingstmontag');
		add(d(8, 1), 'Bundesfeier');
		add(d(12, 25), 'Weihnachten');
		add(d(12, 26), 'Stephanstag');
	}

	return holidays;
}

export function resolveApiWeeklyHours(
	userProfile: HarvestUserProfile | null | undefined,
	companyProfile: HarvestCompanyProfile | null | undefined
): number | null {
	for (const profile of [userProfile, companyProfile]) {
		const cap = profile?.weekly_capacity;
		if (typeof cap === 'number' && cap > 0) {
			return Math.round((cap / 3600) * 10000) / 10000;
		}
	}
	return null;
}

function computeWeekdayTargets(
	weeklyHours: number,
	weekdayMode: WeekdayMode,
	workingDays: readonly boolean[],
	customWeekdayHours: readonly number[]
): number[] {
	if (weekdayMode === 'custom' && customWeekdayHours.length === 7) {
		return customWeekdayHours.map((h) => Math.round(Math.max(0, Number(h || 0)) * 10000) / 10000);
	}
	const days = workingDays.length === 7 ? workingDays : DEFAULT_WORKING_DAYS;
	const activeCount = days.filter(Boolean).length;
	if (activeCount <= 0) return [0, 0, 0, 0, 0, 0, 0];
	const perDay = Math.max(0, Number(weeklyHours || 0)) / activeCount;
	return days.map((active) => (active ? Math.round(perDay * 10000) / 10000 : 0));
}

function getEffectiveScheduleForDate(
	iso: string,
	settings: HarvestSettings,
	apiWeeklyHours: number | null
): { targets: number[]; weeklyHours: number } {
	let matched: SchedulePeriod | null = null;
	const sortedPeriods = settings.schedulePeriods
		.filter((p) => Boolean(p.effectiveFrom))
		.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

	for (const period of sortedPeriods) {
		if (period.effectiveFrom <= iso) matched = period;
	}

	if (matched) {
		const targets = computeWeekdayTargets(
			matched.weeklyHours,
			matched.weekdayMode || 'even',
			matched.workingDays || DEFAULT_WORKING_DAYS,
			matched.customWeekdayHours || DEFAULT_CUSTOM_HOURS
		);
		const sum = targets.reduce((acc, v) => acc + v, 0);
		return { targets, weeklyHours: Math.round(sum * 10000) / 10000 };
	}

	const wkHours =
		settings.capacitySource === 'api' && apiWeeklyHours !== null && apiWeeklyHours > 0
			? apiWeeklyHours
			: settings.manualWeeklyHours || 40;

	const targets = computeWeekdayTargets(
		wkHours,
		settings.weekdayMode,
		settings.workingDays,
		settings.customWeekdayHours
	);
	const sum = targets.reduce((acc, v) => acc + v, 0);
	return { targets, weeklyHours: Math.round(sum * 10000) / 10000 };
}

export function classifyTimeEntry(
	entry: HarvestRawTimeEntry,
	rules: ClassificationRules
): EntryCategory {
	const pid = entry.project?.id != null ? String(entry.project.id) : '';
	const tid = entry.task?.id != null ? String(entry.task.id) : '';

	if (pid && tid && rules.projectTasks[`${pid}:${tid}`]) {
		return rules.projectTasks[`${pid}:${tid}`];
	}
	if (tid && rules.tasks[tid]) {
		return rules.tasks[tid];
	}
	if (pid && rules.projects[pid]) {
		return rules.projects[pid];
	}
	return 'work';
}

function buildAbsenceLookup(absences: AbsenceEntry[]): Map<string, AbsenceEntry> {
	const lookup = new Map<string, AbsenceEntry>();
	for (const item of absences) {
		if (!item.from) continue;
		const dStart = parseIsoUtc(item.from);
		const dEnd = parseIsoUtc(item.to || item.from);
		if (!dStart || !dEnd) continue;
		let cur = dStart <= dEnd ? dStart : dEnd;
		const end = dStart <= dEnd ? dEnd : dStart;
		while (cur <= end) {
			lookup.set(formatIsoUtc(cur), item);
			cur = addDaysUtc(cur, 1);
		}
	}
	return lookup;
}

export function calculateOvertime(
	entries: HarvestRawTimeEntry[],
	rawSettings: HarvestSettings,
	userProfile: HarvestUserProfile | null = null,
	companyProfile: HarvestCompanyProfile | null = null,
	todayIsoOverride?: string
): OvertimeResult {
	const settings = normalizeSettings(rawSettings);
	const todayIso = todayIsoOverride || localTodayIso();
	const todayUtc = parseIsoUtc(todayIso) ?? parseIsoUtc(localTodayIso())!;

	const initialBalanceMinutes = Math.round(settings.initialBalance * 60);
	const parsedStart = parseIsoUtc(settings.startDate);
	const startUtc = parsedStart ?? new Date(Date.UTC(todayUtc.getUTCFullYear(), 0, 1));
	const maxCalcUtc = settings.includeToday ? todayUtc : addDaysUtc(todayUtc, -1);

	// Mindestens bis heute simulieren, damit heutige Timer & aktuelle Woche sichtbar bleiben.
	const simEndUtc = todayUtc < startUtc ? startUtc : todayUtc;
	const apiWeeklyHours = resolveApiWeeklyHours(userProfile, companyProfile);

	const entriesByDate = new Map<string, NormalizedEntry[]>();
	const catalogProjects = new Map<string, CatalogItem>();
	const catalogTasks = new Map<string, CatalogItem>();
	let hasRunningTimer = false;

	for (const entry of entries) {
		if (entry.is_running) hasRunningTimer = true;
		if (!settings.includeRunningTimers && entry.is_running) continue;
		const spent = (entry.spent_date || '').slice(0, 10);
		if (!spent) continue;

		const pid = entry.project?.id != null ? String(entry.project.id) : '';
		const tid = entry.task?.id != null ? String(entry.task.id) : '';
		const pname = entry.project?.name || '—';
		const pcode = entry.project?.code || '';
		const tname = entry.task?.name || '—';
		const minutes = entryDurationMinutes(entry);
		const category = classifyTimeEntry(entry, settings.rules);

		if (pid) {
			let p = catalogProjects.get(pid);
			if (!p) {
				p = {
					id: pid,
					name: pname,
					code: pcode,
					rule: settings.rules.projects[pid] ?? 'default',
					minutes: 0,
					entries: 0
				};
				catalogProjects.set(pid, p);
			}
			p.minutes += minutes;
			p.entries += 1;
		}

		if (tid) {
			let t = catalogTasks.get(tid);
			if (!t) {
				t = {
					id: tid,
					name: tname,
					rule: settings.rules.tasks[tid] ?? 'default',
					minutes: 0,
					entries: 0
				};
				catalogTasks.set(tid, t);
			}
			t.minutes += minutes;
			t.entries += 1;
		}

		const list = entriesByDate.get(spent) ?? [];
		list.push({
			id: entry.id,
			spentDate: spent,
			minutes,
			projectId: pid,
			projectName: pname,
			projectCode: pcode,
			taskId: tid,
			taskName: tname,
			notes: entry.notes || '',
			isRunning: Boolean(entry.is_running),
			category
		});
		entriesByDate.set(spent, list);
	}

	const holidayMap = new Map<string, { name: string; factor: number }>();
	for (let yr = startUtc.getUTCFullYear(); yr <= simEndUtc.getUTCFullYear(); yr++) {
		const pub = getPublicHolidays(yr, settings.holidayRegion);
		for (const [hDate, hName] of Object.entries(pub)) {
			holidayMap.set(hDate, { name: hName, factor: 1 });
		}
	}
	for (const ch of settings.customHolidays) {
		const cDate = (ch.date || '').slice(0, 10);
		if (cDate) {
			const factor = Math.max(0, Math.min(1, Number(ch.factor ?? 1)));
			holidayMap.set(cDate, { name: ch.name || 'Feiertag', factor });
		}
	}

	const absenceLookup = buildAbsenceLookup(settings.absences);
	const allDays: DaySummary[] = [];
	let runningBalanceMinutes = initialBalanceMinutes;

	let cur = startUtc;
	while (cur <= simEndUtc) {
		const iso = formatIsoUtc(cur);
		const weekday = weekdayMondayZero(cur);
		const { isoYear, isoWeek } = getIsoWeek(cur);
		const { targets } = getEffectiveScheduleForDate(iso, settings, apiWeeklyHours);
		const baseTargetMinutes = Math.round(targets[weekday] * 60);

		const dayEntries = entriesByDate.get(iso) ?? [];
		let workMinutes = 0;
		let compMinutes = 0;
		let creditedMinutes = 0;
		let ignoredMinutes = 0;

		for (const e of dayEntries) {
			if (e.category === 'work') workMinutes += e.minutes;
			else if (e.category === 'comp_time') compMinutes += e.minutes;
			else if (e.category === 'credited_absence') creditedMinutes += e.minutes;
			else ignoredMinutes += e.minutes;
		}

		let status: DayStatus = baseTargetMinutes > 0 ? 'working' : 'weekend';
		let note = '';
		let targetMinutes = baseTargetMinutes;

		const overrideInfo = settings.dayOverrides[iso];
		const absenceInfo = absenceLookup.get(iso);
		const holidayInfo = holidayMap.get(iso);

		if (overrideInfo) {
			note = overrideInfo.note || '';
			if (overrideInfo.type === 'vacation' || overrideInfo.type === 'sick' || overrideInfo.type === 'holiday') {
				status = overrideInfo.type;
				targetMinutes = 0;
			} else if (overrideInfo.type === 'comp_time') {
				status = 'comp_time';
				targetMinutes = baseTargetMinutes;
			} else if (overrideInfo.type === 'working') {
				status = 'working';
				if (overrideInfo.targetHours != null) {
					targetMinutes = Math.max(0, Math.round(overrideInfo.targetHours * 60));
				}
			} else {
				status = 'custom';
				if (overrideInfo.targetHours != null) {
					targetMinutes = Math.max(0, Math.round(overrideInfo.targetHours * 60));
				}
			}
		} else if (absenceInfo) {
			note = absenceInfo.note || '';
			if (absenceInfo.type === 'vacation' || absenceInfo.type === 'sick' || absenceInfo.type === 'holiday') {
				status = absenceInfo.type;
				targetMinutes = 0;
			} else if (absenceInfo.type === 'comp_time') {
				status = 'comp_time';
				targetMinutes = baseTargetMinutes;
			} else {
				status = 'custom';
				if (absenceInfo.targetHours != null) {
					targetMinutes = Math.max(0, Math.round(absenceInfo.targetHours * 60));
				}
			}
		} else if (holidayInfo && baseTargetMinutes > 0) {
			note = holidayInfo.name;
			if (holidayInfo.factor >= 1) {
				status = 'holiday';
				targetMinutes = 0;
			} else if (holidayInfo.factor > 0) {
				status = 'half_holiday';
				targetMinutes = Math.round(baseTargetMinutes * (1 - holidayInfo.factor));
			}
		}

		if (compMinutes > 0 && status === 'working') {
			status = 'comp_time';
		}

		const isFuture = cur > maxCalcUtc;
		const effectiveActualMinutes = workMinutes + creditedMinutes;
		const dayTargetEffectiveMinutes = isFuture ? 0 : targetMinutes;
		const dayDeltaMinutes = effectiveActualMinutes - dayTargetEffectiveMinutes;
		runningBalanceMinutes += dayDeltaMinutes;

		let takenCompMinutes = compMinutes;
		if (status === 'comp_time' && compMinutes === 0 && !isFuture) {
			takenCompMinutes = Math.max(0, dayTargetEffectiveMinutes - effectiveActualMinutes);
		}

		// Nur vergangene echte Arbeitstage ohne jeden Eintrag markieren (nie heute, nie Wochenende/Feiertag/Abwesenheit).
		const isUnloggedWorkday =
			!isFuture &&
			iso < todayIso &&
			status === 'working' &&
			dayTargetEffectiveMinutes > 0 &&
			effectiveActualMinutes === 0 &&
			takenCompMinutes === 0 &&
			ignoredMinutes === 0;

		allDays.push({
			date: iso,
			weekday,
			isoYear,
			isoWeek,
			status,
			note,
			isFuture,
			isToday: iso === todayIso,
			baseTargetMinutes,
			scheduledTargetMinutes: targetMinutes,
			targetMinutes: dayTargetEffectiveMinutes,
			workMinutes,
			creditedMinutes,
			actualMinutes: effectiveActualMinutes,
			compTimeMinutes: takenCompMinutes,
			ignoredMinutes,
			deltaMinutes: dayDeltaMinutes,
			cumulativeBalanceMinutes: runningBalanceMinutes,
			isUnloggedWorkday,
			entries: dayEntries
		});

		cur = addDaysUtc(cur, 1);
	}

	const settledDays = allDays.filter((d) => !d.isFuture);
	const currentBalanceMinutes =
		settledDays.length > 0
			? settledDays[settledDays.length - 1].cumulativeBalanceMinutes
			: initialBalanceMinutes;

	let periodTargetMinutes = 0;
	let periodWorkMinutes = 0;
	let periodCreditedMinutes = 0;
	let periodActualMinutes = 0;
	let periodCompTimeMinutes = 0;
	let periodDeltaMinutes = 0;
	let periodVacationDays = 0;
	let periodSickDays = 0;
	let periodHolidayDays = 0;
	let unloggedWorkdays = 0;

	const weeksMap = new Map<string, WeekSummary>();

	for (const d of settledDays) {
		periodTargetMinutes += d.targetMinutes;
		periodWorkMinutes += d.workMinutes;
		periodCreditedMinutes += d.creditedMinutes;
		periodActualMinutes += d.actualMinutes;
		periodCompTimeMinutes += d.compTimeMinutes;
		periodDeltaMinutes += d.deltaMinutes;
		if (d.status === 'vacation') periodVacationDays += 1;
		else if (d.status === 'sick') periodSickDays += 1;
		else if (d.status === 'holiday' || d.status === 'half_holiday') periodHolidayDays += 1;
		if (d.isUnloggedWorkday) unloggedWorkdays += 1;

		const wkKey = `${d.isoYear}-W${String(d.isoWeek).padStart(2, '0')}`;
		let wk = weeksMap.get(wkKey);
		if (!wk) {
			wk = {
				weekKey: wkKey,
				isoYear: d.isoYear,
				isoWeek: d.isoWeek,
				fromDate: d.date,
				toDate: d.date,
				targetMinutes: 0,
				workMinutes: 0,
				creditedMinutes: 0,
				actualMinutes: 0,
				compTimeMinutes: 0,
				deltaMinutes: 0,
				endBalanceMinutes: d.cumulativeBalanceMinutes,
				unloggedWorkdays: 0,
				days: []
			};
			weeksMap.set(wkKey, wk);
		}
		wk.toDate = d.date;
		wk.targetMinutes += d.targetMinutes;
		wk.workMinutes += d.workMinutes;
		wk.creditedMinutes += d.creditedMinutes;
		wk.actualMinutes += d.actualMinutes;
		wk.compTimeMinutes += d.compTimeMinutes;
		wk.deltaMinutes += d.deltaMinutes;
		wk.endBalanceMinutes = d.cumulativeBalanceMinutes;
		if (d.isUnloggedWorkday) wk.unloggedWorkdays += 1;
		wk.days.push(d);
	}

	const { targets: todayTargets, weeklyHours: activeWeeklyHours } = getEffectiveScheduleForDate(
		todayIso,
		settings,
		apiWeeklyHours
	);
	const activeWeeklyMinutes = Math.round(activeWeeklyHours * 60);
	const activeWorkingDays = todayTargets.filter((h) => h > 0).length;
	const avgDailyMinutes =
		activeWorkingDays > 0 ? Math.round(activeWeeklyMinutes / activeWorkingDays) : 480;
	const equivalentDaysOff =
		avgDailyMinutes > 0
			? Math.round((currentBalanceMinutes / avgDailyMinutes) * 100) / 100
			: 0;

	const todayDay = allDays.find((d) => d.isToday);
	const todayActualMinutes = todayDay?.actualMinutes ?? 0;
	const todayTargetMinutes = todayDay
		? todayDay.scheduledTargetMinutes
		: Math.round(todayTargets[weekdayMondayZero(todayUtc)] * 60);
	const todayDeltaMinutes = todayActualMinutes - todayTargetMinutes;

	const todayIsoWeek = getIsoWeek(todayUtc);
	const currentWeekKey = `${todayIsoWeek.isoYear}-W${String(todayIsoWeek.isoWeek).padStart(2, '0')}`;
	const currentWeekDays = allDays.filter(
		(d) => d.isoYear === todayIsoWeek.isoYear && d.isoWeek === todayIsoWeek.isoWeek
	);
	const currentWeek =
		currentWeekDays.length > 0
			? {
					weekKey: currentWeekKey,
					isoWeek: todayIsoWeek.isoWeek,
					targetMinutes: currentWeekDays.reduce((s, d) => s + d.targetMinutes, 0),
					actualMinutes: currentWeekDays.reduce((s, d) => s + d.actualMinutes, 0),
					compTimeMinutes: currentWeekDays.reduce((s, d) => s + d.compTimeMinutes, 0),
					deltaMinutes: currentWeekDays.reduce((s, d) => s + d.deltaMinutes, 0)
				}
			: null;

	return {
		summary: {
			currentBalanceMinutes,
			currentBalance: Math.round((currentBalanceMinutes / 60) * 100) / 100,
			initialBalanceMinutes,
			equivalentDaysOff,
			avgDailyMinutes,
			activeWeeklyMinutes,
			apiWeeklyMinutes: apiWeeklyHours !== null ? Math.round(apiWeeklyHours * 60) : null,
			startDate: formatIsoUtc(startUtc),
			maxCalcDate: formatIsoUtc(maxCalcUtc),
			periodTargetMinutes,
			periodWorkMinutes,
			periodCreditedMinutes,
			periodActualMinutes,
			periodCompTimeMinutes,
			periodDeltaMinutes,
			periodVacationDays,
			periodSickDays,
			periodHolidayDays,
			unloggedWorkdays,
			todayIso,
			todayActualMinutes,
			todayTargetMinutes,
			todayDeltaMinutes,
			hasRunningTimer,
			currentWeek
		},
		days: settledDays,
		weeks: [...weeksMap.values()],
		catalog: {
			projects: [...catalogProjects.values()].sort((a, b) => b.minutes - a.minutes),
			tasks: [...catalogTasks.values()].sort((a, b) => b.minutes - a.minutes)
		}
	};
}

export function detectCompTimeCandidates(tasks: CatalogItem[]): CatalogItem[] {
	return tasks.filter(
		(t) =>
			t.rule === 'default' &&
			COMP_TIME_KEYWORDS.some((kw) => t.name.toLowerCase().includes(kw))
	);
}

export interface DailyBreakSummary {
	breakMinutes: number;
	firstStartMinutes: number | null;
	lastEndMinutes: number | null;
	hasTimestamps: boolean;
}

/**
 * Berechnet Pausen zwischen gebuchten Zeitbloecken eines Tages (ab erstem Arbeitsbeginn).
 * Ueberlappende Buchungen werden zuerst verschmolzen; Freizeit nach der letzten Buchung
 * (Feierabend) zaehlt ausdruecklich nicht als Pause.
 */
export function calculateDailyBreaks(entries: HarvestRawTimeEntry[]): DailyBreakSummary {
	const intervals: Array<{ start: number; end: number }> = [];

	for (const entry of entries) {
		const start = parseClockMinutes(entry.started_time);
		if (start === null) continue;

		let end: number | null = null;
		if (entry.is_running) {
			const dur = Math.max(0, Math.round(Number(entry.hours ?? 0) * 60));
			end = start + dur;
		} else {
			const parsedEnd = parseClockMinutes(entry.ended_time);
			if (parsedEnd !== null) {
				end = parsedEnd < start ? parsedEnd + 24 * 60 : parsedEnd;
			} else {
				const dur = Math.max(0, Math.round(Number(entry.hours ?? 0) * 60));
				end = start + dur;
			}
		}

		intervals.push({ start, end: Math.max(start, end) });
	}

	if (intervals.length === 0) {
		return {
			breakMinutes: 0,
			firstStartMinutes: null,
			lastEndMinutes: null,
			hasTimestamps: false
		};
	}

	intervals.sort((a, b) => a.start - b.start || a.end - b.end);

	const merged: Array<{ start: number; end: number }> = [{ ...intervals[0] }];
	for (let i = 1; i < intervals.length; i++) {
		const prev = merged[merged.length - 1];
		const cur = intervals[i];
		if (cur.start <= prev.end) {
			prev.end = Math.max(prev.end, cur.end);
		} else {
			merged.push({ ...cur });
		}
	}

	let breakMinutes = 0;
	for (let i = 1; i < merged.length; i++) {
		breakMinutes += Math.max(0, merged[i].start - merged[i - 1].end);
	}

	return {
		breakMinutes,
		firstStartMinutes: merged[0].start,
		lastEndMinutes: merged[merged.length - 1].end,
		hasTimestamps: true
	};
}

export interface TargetFinishEstimate {
	status: 'pending' | 'reached';
	estimatedEndMinutes: number | null;
	remainingWorkMinutes: number;
	breakTakenMinutes: number;
	plannedBreakMinutes: number;
	remainingBreakMinutes: number;
	breakExceededMinutes: number;
	hasRunningTimer: boolean;
}

/**
 * Berechnet die voraussichtliche Uhrzeit, zu der die heutige Soll-Arbeitszeit erreicht ist.
 * Plant `plannedBreakMinutes` taegliche Pause ein; uebersteigen die bisherigen Pausen
 * (inkl. einer aktuell laufenden Pause zwischen letztem Block und `nowMinutes`) den Plan,
 * verschiebt sich das erwartete Arbeitsende entsprechend nach hinten.
 */
export function estimateTargetFinish(params: {
	todayEntries: HarvestRawTimeEntry[];
	todayTargetMinutes: number;
	plannedBreakMinutes: number;
	nowMinutes: number;
	rules?: ClassificationRules;
}): TargetFinishEstimate | null {
	const { todayEntries, todayTargetMinutes, plannedBreakMinutes, nowMinutes, rules } = params;
	if (todayTargetMinutes <= 0) return null;

	const effectiveRules: ClassificationRules = rules ?? {
		projects: {},
		tasks: {},
		projectTasks: {}
	};

	const relevantEntries = todayEntries.filter((entry) => {
		const category = classifyTimeEntry(entry, effectiveRules);
		return category === 'work' || category === 'credited_absence';
	});

	if (relevantEntries.length === 0) return null;

	const actualMinutes = relevantEntries.reduce((sum, e) => sum + entryDurationMinutes(e), 0);
	const breaks = calculateDailyBreaks(relevantEntries);
	const hasRunningTimer = relevantEntries.some((e) => Boolean(e.is_running));
	const planned = Math.max(0, Math.round(plannedBreakMinutes));
	const remainingWorkMinutes = Math.max(0, Math.round(todayTargetMinutes) - actualMinutes);

	const ongoingBreak =
		!hasRunningTimer &&
		breaks.hasTimestamps &&
		breaks.lastEndMinutes !== null &&
		remainingWorkMinutes > 0
			? Math.max(0, nowMinutes - breaks.lastEndMinutes)
			: 0;

	const breakTakenMinutes = breaks.breakMinutes + ongoingBreak;
	const breakExceededMinutes = Math.max(0, breakTakenMinutes - planned);

	if (remainingWorkMinutes === 0) {
		return {
			status: 'reached',
			estimatedEndMinutes: null,
			remainingWorkMinutes: 0,
			breakTakenMinutes,
			plannedBreakMinutes: planned,
			remainingBreakMinutes: 0,
			breakExceededMinutes,
			hasRunningTimer
		};
	}

	const remainingBreakMinutes = Math.max(0, planned - breakTakenMinutes);

	// Bei laufendem Timer dient der Snapshot-Endpunkt als Referenz, damit Poll-Verzoegerung
	// zwischen zwei Harvest-Syncs nicht als kuenstliche Pause gezaehlt wird.
	let referenceMinutes: number;
	if (hasRunningTimer && breaks.hasTimestamps && breaks.lastEndMinutes !== null) {
		referenceMinutes = breaks.lastEndMinutes;
	} else if (breaks.hasTimestamps && breaks.lastEndMinutes !== null) {
		referenceMinutes = Math.max(nowMinutes, breaks.lastEndMinutes);
	} else {
		referenceMinutes = nowMinutes;
	}

	return {
		status: 'pending',
		estimatedEndMinutes: referenceMinutes + remainingWorkMinutes + remainingBreakMinutes,
		remainingWorkMinutes,
		breakTakenMinutes,
		plannedBreakMinutes: planned,
		remainingBreakMinutes,
		breakExceededMinutes,
		hasRunningTimer
	};
}

export function formatClockTime(
	totalMinutes: number,
	options: { hour12?: boolean } = {}
): string {
	const { hour12 = false } = options;
	const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
	const h24 = Math.floor(normalized / 60);
	const m = normalized % 60;
	const mm = String(m).padStart(2, '0');
	if (hour12) {
		const suffix = h24 >= 12 ? 'PM' : 'AM';
		const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
		return `${h12}:${mm} ${suffix}`;
	}
	return `${String(h24).padStart(2, '0')}:${mm}`;
}

export function formatMinutes(
	minutes: number,
	format: TimeFormat,
	options: { signed?: boolean; locale?: string; unit?: string } = {}
): string {
	const { signed = false, locale = 'de-DE', unit = 'h' } = options;
	const rounded = Math.round(minutes);

	if (format === 'hhmm') {
		const sign = signed ? (rounded > 0 ? '+' : rounded < 0 ? '−' : '') : rounded < 0 ? '−' : '';
		const abs = Math.abs(rounded);
		const h = Math.floor(abs / 60);
		const m = abs % 60;
		return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	const hours = rounded / 60;
	const sign = signed ? (hours > 0.004 ? '+' : hours < -0.004 ? '−' : '') : hours < -0.004 ? '−' : '';
	const absStr = Math.abs(hours).toFixed(2);
	const localized = locale.startsWith('de') ? absStr.replace('.', ',') : absStr;
	return unit ? `${sign}${localized} ${unit}` : `${sign}${localized}`;
}
