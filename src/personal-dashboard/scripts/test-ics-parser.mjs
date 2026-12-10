import assert from 'node:assert/strict';
import { parseICS } from '../src/lib/icsParser.ts';

let passed = 0;
function test(name, fn) {
	fn();
	passed += 1;
	console.log(`  ok - ${name}`);
}

const WIN_START = new Date('2026-12-01T00:00:00Z');
const WIN_END = new Date('2026-12-31T23:59:59Z');

test('RECURRENCE-ID override does not duplicate recurring event', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:standup@google.com
DTSTART:20261210T090000Z
DTEND:20261210T093000Z
RRULE:FREQ=DAILY;COUNT=3
SUMMARY:Daily Standup
END:VEVENT
BEGIN:VEVENT
UID:standup@google.com
RECURRENCE-ID:20261211T090000Z
DTSTART:20261211T100000Z
DTEND:20261211T103000Z
SUMMARY:Daily Standup (moved)
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 3);
	assert.equal(events[0].start.toISOString(), '2026-12-10T09:00:00.000Z');
	assert.equal(events[1].start.toISOString(), '2026-12-11T10:00:00.000Z');
	assert.equal(events[1].title, 'Daily Standup (moved)');
	assert.equal(events[2].start.toISOString(), '2026-12-12T09:00:00.000Z');
});

test('STATUS:CANCELLED exceptions and events are excluded', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:weekly@google.com
DTSTART:20261207T090000Z
DTEND:20261207T100000Z
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:Weekly
END:VEVENT
BEGIN:VEVENT
UID:weekly@google.com
RECURRENCE-ID:20261214T090000Z
STATUS:CANCELLED
DTSTART:20261214T090000Z
DTEND:20261214T100000Z
SUMMARY:Weekly
END:VEVENT
BEGIN:VEVENT
UID:cancelled-single@google.com
STATUS:CANCELLED
DTSTART:20261215T120000Z
DTEND:20261215T130000Z
SUMMARY:Cancelled Meeting
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 2);
	assert.deepEqual(
		events.map((e) => e.start.toISOString()),
		['2026-12-07T09:00:00.000Z', '2026-12-21T09:00:00.000Z']
	);
});

test('Duplicate VEVENT blocks with identical UID and start are deduplicated', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:dup@google.com
DTSTART:20261212T140000Z
DTEND:20261212T150000Z
SUMMARY:Architecture Review
END:VEVENT
BEGIN:VEVENT
UID:dup@google.com
DTSTART:20261212T140000Z
DTEND:20261212T150000Z
SUMMARY:Architecture Review
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 1);
	assert.equal(events[0].title, 'Architecture Review');
});

test('Multi-year daily recurring event still reaches current window (beyond 500 occurrences)', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:longrunning@google.com
DTSTART:20240101T080000Z
DTEND:20240101T081500Z
RRULE:FREQ=DAILY
SUMMARY:Morning Check-in
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, {
		windowStart: new Date('2026-12-10T00:00:00Z'),
		windowEnd: new Date('2026-12-12T23:59:59Z')
	});
	assert.equal(events.length, 3);
	assert.equal(events[0].start.toISOString(), '2026-12-10T08:00:00.000Z');
});

test('Orphan RECURRENCE-ID event (without master) is preserved', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:orphan@google.com
RECURRENCE-ID:20261215T110000Z
DTSTART:20261215T110000Z
DTEND:20261215T120000Z
SUMMARY:Guest Session
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 1);
	assert.equal(events[0].title, 'Guest Session');
});

test('VTIMEZONE Europe/Berlin resolves local times and mixed UTC RECURRENCE-ID cleanly', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Europe/Berlin
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:berlin@google.com
DTSTART;TZID=Europe/Berlin:20261207T100000
DTEND;TZID=Europe/Berlin:20261207T110000
RRULE:FREQ=WEEKLY;COUNT=2
SUMMARY:Jour Fixe
END:VEVENT
BEGIN:VEVENT
UID:berlin@google.com
RECURRENCE-ID:20261214T090000Z
DTSTART:20261214T130000Z
DTEND:20261214T140000Z
SUMMARY:Jour Fixe (verschoben)
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 2);
	assert.equal(events[0].start.toISOString(), '2026-12-07T09:00:00.000Z');
	assert.equal(events[1].start.toISOString(), '2026-12-14T13:00:00.000Z');
	assert.equal(events[1].title, 'Jour Fixe (verschoben)');
});

test('Extracts Google Meet link and strips boilerplate while preserving custom notes', () => {
	const ics = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:meet1@google.com
DTSTART:20261230T130000Z
DTEND:20261230T140000Z
SUMMARY:Team Meeting
LOCATION:Konferenzraum Hof
DESCRIPTION:Über Google Meet teilnehmen:\\nhttps://meet.google.com/nzb-ixuc-qck\\nOder telefonisch: (DE) +49 40 8081616453\\nPIN: 488107732#
END:VEVENT
BEGIN:VEVENT
UID:meet2@google.com
DTSTART:20261230T150000Z
DTEND:20261230T160000Z
SUMMARY:Planning with Agenda
DESCRIPTION:Agenda: Q1 Roadmap\\n\\nÜber Google Meet teilnehmen:\\nhttps://meet.google.com/abc-defg-hij\\nOder telefonisch: +49 40 12345
END:VEVENT
END:VCALENDAR`;

	const events = parseICS(ics, { windowStart: WIN_START, windowEnd: WIN_END });
	assert.equal(events.length, 2);
	assert.equal(events[0].meetingUrl, 'https://meet.google.com/nzb-ixuc-qck');
	assert.equal(events[0].description, undefined);
	assert.equal(events[1].meetingUrl, 'https://meet.google.com/abc-defg-hij');
	assert.equal(events[1].description, 'Agenda: Q1 Roadmap');
});

console.log(`\nAll ${passed} ICS parser tests passed.`);
