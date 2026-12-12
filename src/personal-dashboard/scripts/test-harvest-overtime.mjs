import assert from 'node:assert/strict';
import {
	calculateDailyBreaks,
	calculateOvertime,
	createDefaultSettings,
	detectCompTimeCandidates,
	easterSunday,
	estimateTargetFinish,
	formatClockTime,
	formatMinutes,
	getPublicHolidays
} from '../src/lib/harvestOvertime.ts';
import { classifyTarget } from '../src/lib/server/proxyTargets.ts';

let passed = 0;
function test(name, fn) {
	fn();
	passed += 1;
	console.log(`  ok - ${name}`);
}

test('easterSunday matches known years', () => {
	assert.equal(easterSunday(2025).toISOString().slice(0, 10), '2025-04-20');
	assert.equal(easterSunday(2026).toISOString().slice(0, 10), '2026-04-05');
});

test('German regional holidays match expected states', () => {
	const nw2026 = getPublicHolidays(2026, 'DE-NW');
	assert.ok('2026-06-04' in nw2026, 'Fronleichnam');
	assert.ok('2026-11-01' in nw2026, 'Allerheiligen');
	assert.ok(!('2026-10-31' in nw2026), 'Not Reformationstag');

	const be2026 = getPublicHolidays(2026, 'DE-BE');
	assert.ok('2026-03-08' in be2026, 'Frauentag');

	const sn2026 = getPublicHolidays(2026, 'DE-SN');
	assert.ok('2026-11-18' in sn2026, 'Buss- und Bettag');
});

test('API weekly capacity, comp_time and credited_absence rules', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-01-05';
	settings.initialBalance = 10;
	settings.holidayRegion = 'NONE';
	settings.capacitySource = 'api';
	settings.rules.tasks['205'] = 'comp_time';
	settings.rules.tasks['206'] = 'credited_absence';

	const user = { weekly_capacity: 144000 }; // 40h/wk
	const entries = [
		{ id: 1, spent_date: '2026-01-05', hours: 10, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } },
		{ id: 2, spent_date: '2026-01-06', hours: 8, project: { id: 1, name: 'P' }, task: { id: 205, name: 'Überstundenabbau' } },
		{ id: 3, spent_date: '2026-01-07', hours: 8, project: { id: 1, name: 'P' }, task: { id: 206, name: 'Urlaub' } }
	];

	const res = calculateOvertime(entries, settings, user, null, '2026-01-08');
	assert.equal(res.summary.apiWeeklyMinutes, 2400);
	assert.equal(res.summary.currentBalance, 4);
	assert.equal(res.summary.periodCompTimeMinutes, 480);
	assert.equal(res.summary.periodCreditedMinutes, 480);
	assert.equal(res.summary.periodWorkMinutes, 600);
});

test('Custom weekday targets and schedule period change', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-01-05';
	settings.holidayRegion = 'NONE';
	settings.capacitySource = 'manual';
	settings.manualWeeklyHours = 40;
	settings.weekdayMode = 'custom';
	settings.customWeekdayHours = [8.5, 8.5, 8.5, 8.5, 6, 0, 0];
	settings.schedulePeriods = [
		{
			effectiveFrom: '2026-01-12',
			weeklyHours: 30,
			weekdayMode: 'even',
			workingDays: [true, true, true, true, true, false, false],
			customWeekdayHours: [6, 6, 6, 6, 6, 0, 0]
		}
	];

	const entries = [
		{ id: 1, spent_date: '2026-01-09', hours: 6, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } },
		{ id: 2, spent_date: '2026-01-12', hours: 7, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } }
	];

	const res = calculateOvertime(entries, settings, null, null, '2026-01-13');
	const byDate = new Map(res.days.map((d) => [d.date, d]));
	assert.equal(byDate.get('2026-01-08')?.targetMinutes, 510);
	assert.equal(byDate.get('2026-01-09')?.targetMinutes, 360);
	assert.equal(byDate.get('2026-01-09')?.deltaMinutes, 0);
	assert.equal(byDate.get('2026-01-12')?.targetMinutes, 360);
	assert.equal(byDate.get('2026-01-12')?.deltaMinutes, 60);
});

test('includeToday and includeRunningTimers toggles', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-01-05';
	settings.holidayRegion = 'NONE';
	settings.capacitySource = 'manual';
	settings.manualWeeklyHours = 40;
	settings.includeToday = false;
	settings.includeRunningTimers = false;

	const entries = [
		{ id: 1, spent_date: '2026-01-05', hours: 9, is_running: false, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } },
		{ id: 2, spent_date: '2026-01-06', hours: 2, is_running: true, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } }
	];

	const resExcluded = calculateOvertime(entries, settings, null, null, '2026-01-06');
	assert.equal(resExcluded.summary.currentBalance, 1);
	assert.equal(resExcluded.summary.hasRunningTimer, true);

	settings.includeToday = true;
	settings.includeRunningTimers = true;
	const resIncluded = calculateOvertime(entries, settings, null, null, '2026-01-06');
	assert.equal(resIncluded.summary.currentBalance, -5);
});

test('Exact minute precision avoids Harvest 2-decimal rounding drift', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-12-01';
	settings.holidayRegion = 'NONE';
	settings.capacitySource = 'manual';
	settings.manualWeeklyHours = 40;
	settings.includeToday = true;

	const entries = [
		{ id: 1, spent_date: '2026-12-01', hours: 5.75, started_time: '13:00', ended_time: '18:45', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 2, spent_date: '2026-12-01', hours: 2.25, started_time: '10:00', ended_time: '12:15', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 3, spent_date: '2026-12-02', hours: 2.83, started_time: '15:00', ended_time: '17:50', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 4, spent_date: '2026-12-02', hours: 1.0, started_time: '14:00', ended_time: '15:00', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 5, spent_date: '2026-12-02', hours: 1.0, started_time: '13:00', ended_time: '14:00', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 6, spent_date: '2026-12-02', hours: 3.33, started_time: '8:40', ended_time: '12:00', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 7, spent_date: '2026-12-03', hours: 1.0, started_time: '19:10', ended_time: '20:10', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 8, spent_date: '2026-12-03', hours: 4.33, started_time: '13:40', ended_time: '18:00', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } },
		{ id: 9, spent_date: '2026-12-03', hours: 4.33, started_time: '8:40', ended_time: '13:00', project: { id: 1, name: 'P' }, task: { id: 1, name: 'T' } }
	];

	const res = calculateOvertime(entries, settings, null, null, '2026-12-03');
	assert.equal(res.summary.currentBalanceMinutes, 110);
	assert.equal(formatMinutes(110, 'hhmm', { signed: true }), '+01:50');
	assert.equal(formatMinutes(-75, 'hhmm', { signed: true }), '−01:15');
	assert.equal(formatMinutes(90, 'decimal', { signed: true, locale: 'de-DE', unit: 'Std.' }), '+1,50 Std.');
});

test('Absences, custom half-holidays, and smart comp-time detection', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-12-21';
	settings.holidayRegion = 'DE-NW';
	settings.capacitySource = 'manual';
	settings.manualWeeklyHours = 40;
	settings.includeToday = true;
	settings.customHolidays = [{ date: '2026-12-24', name: 'Heiligabend', factor: 0.5 }];
	settings.absences = [{ id: 'a1', from: '2026-12-22', to: '2026-12-22', type: 'vacation', note: 'Urlaub' }];

	const entries = [
		{ id: 1, spent_date: '2026-12-21', hours: 8, project: { id: 1, name: 'P' }, task: { id: 99, name: 'Überstundenabbau' } },
		{ id: 2, spent_date: '2026-12-24', hours: 4, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } }
	];

	const res = calculateOvertime(entries, settings, null, null, '2026-12-25');
	const byDate = new Map(res.days.map((d) => [d.date, d]));
	assert.equal(byDate.get('2026-12-22')?.targetMinutes, 0);
	assert.equal(byDate.get('2026-12-24')?.targetMinutes, 240);
	assert.equal(byDate.get('2026-12-24')?.deltaMinutes, 0);
	assert.equal(byDate.get('2026-12-25')?.targetMinutes, 0);

	const candidates = detectCompTimeCandidates(res.catalog.tasks);
	assert.equal(candidates.length, 1);
	assert.equal(candidates[0].id, '99');
});

test('Unlogged workdays are flagged while weekends, holidays, and absences are not', () => {
	const settings = createDefaultSettings();
	settings.startDate = '2026-01-05'; // Mon
	settings.holidayRegion = 'NONE';
	settings.capacitySource = 'manual';
	settings.manualWeeklyHours = 40;
	settings.workingDays = [true, true, true, true, true, false, false];
	settings.includeToday = false;
	settings.absences = [{ id: 'v1', from: '2026-01-07', to: '2026-01-07', type: 'vacation', note: 'Urlaub' }];
	settings.customHolidays = [{ date: '2026-01-08', name: 'Feiertag', factor: 1 }];

	const entries = [
		// Mon logged, Tue unlogged (should flag!), Wed vacation, Thu holiday, Fri unlogged (should flag!), Sat/Sun weekend (no flag)
		{ id: 1, spent_date: '2026-01-05', hours: 8, project: { id: 1, name: 'P' }, task: { id: 1, name: 'Dev' } }
	];

	const res = calculateOvertime(entries, settings, null, null, '2026-01-12'); // settles Mon Jan 5 .. Sun Jan 11
	const byDate = new Map(res.days.map((d) => [d.date, d]));
	assert.equal(byDate.get('2026-01-05')?.isUnloggedWorkday, false);
	assert.equal(byDate.get('2026-01-06')?.isUnloggedWorkday, true);
	assert.equal(byDate.get('2026-01-07')?.isUnloggedWorkday, false);
	assert.equal(byDate.get('2026-01-08')?.isUnloggedWorkday, false);
	assert.equal(byDate.get('2026-01-09')?.isUnloggedWorkday, true);
	assert.equal(byDate.get('2026-01-10')?.isUnloggedWorkday, false);
	assert.equal(byDate.get('2026-01-11')?.isUnloggedWorkday, false);
	assert.equal(res.summary.unloggedWorkdays, 2);
	assert.equal(res.weeks[0].unloggedWorkdays, 2);

	// Heute (auch bei includeToday: true) darf noch nicht als ungeloggter Arbeitstag gezaehlt werden.
	settings.includeToday = true;
	const resToday = calculateOvertime(entries, settings, null, null, '2026-01-06'); // Tue (today, 0h)
	const byDateToday = new Map(resToday.days.map((d) => [d.date, d]));
	assert.equal(byDateToday.get('2026-01-06')?.isToday, true);
	assert.equal(byDateToday.get('2026-01-06')?.isUnloggedWorkday, false);
	assert.equal(resToday.summary.unloggedWorkdays, 0);
});

test('Daily break calculation sums gaps between bookings and merges overlaps', () => {
	// 09:00-12:40 and 13:20-17:40 -> 40 min break
	const res1 = calculateDailyBreaks([
		{ id: 1, started_time: '13:20', ended_time: '17:40', hours: 4.33 },
		{ id: 2, started_time: '09:00', ended_time: '12:40', hours: 3.67 }
	]);
	assert.equal(res1.hasTimestamps, true);
	assert.equal(res1.breakMinutes, 40);

	// Overlapping 09:00-12:00 + 11:30-12:30, then 13:00-15:00, then running from 15:15 -> 30 + 15 = 45 min break
	const res2 = calculateDailyBreaks([
		{ id: 1, started_time: '09:00', ended_time: '12:00', hours: 3 },
		{ id: 2, started_time: '11:30', ended_time: '12:30', hours: 1 },
		{ id: 3, started_time: '13:00', ended_time: '15:00', hours: 2 },
		{ id: 4, started_time: '15:15', is_running: true, hours: 0.25 }
	]);
	assert.equal(res2.breakMinutes, 45);

	// Duration-only entries without timestamps -> hasTimestamps false
	const res3 = calculateDailyBreaks([{ id: 1, hours: 4 }]);
	assert.equal(res3.hasTimestamps, false);
	assert.equal(res3.breakMinutes, 0);
});

test('Target finish estimate includes planned break and shifts when break is exceeded', () => {
	// 09:00-11:00 running (2h), target 8h, planned 30m -> 17:30 (even if poll is 5m old at 11:05)
	const running = estimateTargetFinish({
		todayEntries: [{ id: 1, started_time: '09:00', hours: 2, is_running: true }],
		todayTargetMinutes: 480,
		plannedBreakMinutes: 30,
		nowMinutes: 11 * 60 + 5
	});
	assert.equal(running?.status, 'pending');
	assert.equal(running?.estimatedEndMinutes, 17 * 60 + 30);
	assert.equal(running?.breakExceededMinutes, 0);
	assert.equal(formatClockTime(running?.estimatedEndMinutes ?? 0), '17:30');

	// 09:00-12:00 (3h), 45m break, 12:45-13:00 running -> 15m over 30m planned -> 17:45
	const exceeded = estimateTargetFinish({
		todayEntries: [
			{ id: 1, started_time: '09:00', ended_time: '12:00', hours: 3 },
			{ id: 2, started_time: '12:45', hours: 0.25, is_running: true }
		],
		todayTargetMinutes: 480,
		plannedBreakMinutes: 30,
		nowMinutes: 13 * 60 + 5
	});
	assert.equal(exceeded?.status, 'pending');
	assert.equal(exceeded?.breakTakenMinutes, 45);
	assert.equal(exceeded?.breakExceededMinutes, 15);
	assert.equal(exceeded?.estimatedEndMinutes, 17 * 60 + 45);

	// Currently on break after 09:00-12:00: at 12:20 (20m break) still 17:30; at 12:45 (45m break) shifts to 17:45
	const onShortBreak = estimateTargetFinish({
		todayEntries: [{ id: 1, started_time: '09:00', ended_time: '12:00', hours: 3 }],
		todayTargetMinutes: 480,
		plannedBreakMinutes: 30,
		nowMinutes: 12 * 60 + 20
	});
	assert.equal(onShortBreak?.estimatedEndMinutes, 17 * 60 + 30);
	assert.equal(onShortBreak?.breakExceededMinutes, 0);

	const onLongBreak = estimateTargetFinish({
		todayEntries: [{ id: 1, started_time: '09:00', ended_time: '12:00', hours: 3 }],
		todayTargetMinutes: 480,
		plannedBreakMinutes: 30,
		nowMinutes: 12 * 60 + 45
	});
	assert.equal(onLongBreak?.estimatedEndMinutes, 17 * 60 + 45);
	assert.equal(onLongBreak?.breakExceededMinutes, 15);

	// Target already reached
	const reached = estimateTargetFinish({
		todayEntries: [{ id: 1, started_time: '09:00', ended_time: '17:00', hours: 8 }],
		todayTargetMinutes: 480,
		plannedBreakMinutes: 30,
		nowMinutes: 17 * 60
	});
	assert.equal(reached?.status, 'reached');
	assert.equal(reached?.estimatedEndMinutes, null);

	// No entries yet or weekend/holiday target 0 -> null
	assert.equal(
		estimateTargetFinish({
			todayEntries: [],
			todayTargetMinutes: 480,
			plannedBreakMinutes: 30,
			nowMinutes: 9 * 60
		}),
		null
	);
	assert.equal(
		estimateTargetFinish({
			todayEntries: [{ id: 1, started_time: '10:00', hours: 1, is_running: true }],
			todayTargetMinutes: 0,
			plannedBreakMinutes: 30,
			nowMinutes: 11 * 60
		}),
		null
	);
});

test('Proxy target allows api.harvestapp.com with credentials', () => {
	const decision = classifyTarget('https://api.harvestapp.com/v2/users/me', 'GET');
	assert.equal(decision.kind, 'api');
	assert.equal(decision.forwardCredentials, true);
});

console.log(`\nAll ${passed} Harvest overtime tests passed.`);
