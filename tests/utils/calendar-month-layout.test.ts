import { Colors } from "@/constants/colors";
import { addDays, expandOccurrences } from "@/utils/calendar";
import { calendarDisplayItems } from "@/utils/calendar-display";
import { layoutCalendarWeek, layoutCalendarWeeks, monthLayoutItems } from "@/utils/calendar-month-layout";
import { getContrastRatio, getReadableTextColor } from "@/utils/colors";

import { calendarTestEvent } from "../helpers/calendar";

import type { CalendarException } from "@/types/calendar";
import type { MonthLayoutItem } from "@/utils/calendar-month-layout";

const week = (from = "2026-12-06") => Array.from({ length: 7 }, (_, i) => addDays(from, i));
const item = (patch: Partial<MonthLayoutItem> = {}): MonthLayoutItem => ({ occurrenceKey: "one", title: "Lunch", colorKey: "pink", startDate: "2026-12-07", endDate: "2026-12-07", isAllDay: true, startTime: "", ...patch });

it.each([
    ["2026-12-07", "2026-12-11", "2026-12-06", 1, 5, false, false],
    ["2026-12-04", "2026-12-08", "2026-11-29", 5, 2, false, true],
    ["2026-12-04", "2026-12-08", "2026-12-06", 0, 3, true, false],
    ["2026-11-30", "2026-12-02", "2026-11-29", 1, 3, false, false],
    ["2026-12-30", "2027-01-02", "2026-12-27", 3, 4, false, false],
    ["2026-11-30", "2027-01-10", "2026-12-06", 0, 7, true, true],
])("segments %s–%s in week %s", (startDate, endDate, from, startColumn, columnSpan, continuesBefore, continuesAfter) => {
    const layout = layoutCalendarWeek(week(from as string), [item({ startDate: startDate as string, endDate: endDate as string })], 3);
    expect(layout.segments).toEqual([expect.objectContaining({ startColumn, columnSpan, continuesBefore, continuesAfter, title: "Lunch", colorKey: "pink" })]);
});
it("places single-day events deterministically, deduplicates keys and reports actual hidden events", () => {
    const items = [item({ occurrenceKey: "late", isAllDay: false, startTime: "17:00" }), item({ occurrenceKey: "early", isAllDay: false, startTime: "09:00" }), item({ occurrenceKey: "all" }), item({ occurrenceKey: "other", isAllDay: false, startTime: "18:00" })];
    const a = layoutCalendarWeek(week(), [...items, items[0]], 3);
    expect(a).toEqual(layoutCalendarWeek(week(), [...items].reverse(), 3));
    expect(a.segments.map((s) => [s.occurrenceKey, s.lane])).toEqual([["all", 0], ["early", 1], ["late", 2]]);
    expect(a.overflow).toEqual([0, 1, 0, 0, 0, 0, 0]);
    expect(a.eventCounts[1]).toBe(4);
});
it("keeps bars contiguous without overlap and does not count empty lanes as hidden events", () => {
    const items = [0, 1, 2].map((i) => item({ occurrenceKey: `short${i}`, startDate: "2026-12-04", endDate: "2026-12-07" }));
    items.push(item({ occurrenceKey: "long", startDate: "2026-12-06", endDate: "2026-12-11" }));
    const layout = layoutCalendarWeek(week(), items, 3);
    for (let lane = 0; lane < 3; lane++) for (let column = 0; column < 7; column++) {
        expect(layout.segments.filter((s) => s.lane === lane && s.startColumn <= column && s.startColumn + s.columnSpan > column).length).toBeLessThanOrEqual(1);
    }
    expect(layout.overflow[2]).toBe(1);
    expect(layout.segments.every((s) => s.columnSpan === 2)).toBe(true);
});
it("prioritizes multi-day bars and preserves continuing lanes across rows", () => {
    const items = [item({ occurrenceKey: "carry", startDate: "2026-12-04", endDate: "2026-12-09" }), item({ occurrenceKey: "other", startDate: "2026-12-03", endDate: "2026-12-05" }), item({ occurrenceKey: "single", startDate: "2026-12-04", endDate: "2026-12-04" })];
    const weeks = layoutCalendarWeeks("2026-11-29", items, 3);
    const first = weeks[0].segments.find((s) => s.occurrenceKey === "carry")!;
    const next = weeks[1].segments.find((s) => s.occurrenceKey === "carry")!;
    expect(first.lane).toBe(next.lane);
    expect(next).toMatchObject({ startColumn: 0, columnSpan: 4, continuesBefore: true });
});
it.each([["2026-12-08T01:30:00Z", 2], ["2026-12-07T16:00:00Z", 1]])("uses existing exclusive timed-end semantics for %s", (ends_at, columnSpan) => {
    const events = [calendarTestEvent({ is_all_day: false, start_date: null, end_date: null, starts_at: "2026-12-07T15:30:00Z", ends_at })];
    const occurrences = expandOccurrences(events, [], "2026-12-06", "2026-12-12");
    const items = monthLayoutItems(calendarDisplayItems(occurrences, "2026-12-06", "2026-12-12"));
    expect(layoutCalendarWeek(week(), items, 3).segments[0]).toMatchObject({ startColumn: 1, columnSpan });
});
it("uses effective recurring dates after cancellations, overrides and inclusive recurrence end", () => {
    const master = calendarTestEvent({ start_date: "2026-12-07", end_date: "2026-12-09", recurrence_rule: "FREQ=DAILY", recurrence_end_date: "2026-12-09" });
    const exception = (patch: Partial<CalendarException>): CalendarException => ({ ...master, id: "exception", event_id: master.id, original_date: "2026-12-08", is_cancelled: true, ...patch });
    const occurrences = expandOccurrences([master], [exception({}), exception({ id: "move", original_date: "2026-12-09", is_cancelled: false, start_date: "2026-12-10", end_date: "2026-12-12" })], "2026-12-06", "2026-12-12");
    const layout = layoutCalendarWeek(week(), monthLayoutItems(calendarDisplayItems(occurrences, "2026-12-06", "2026-12-12")), 3);
    expect(layout.segments).toHaveLength(2);
    expect(new Set(layout.segments.map((s) => s.occurrenceKey)).size).toBe(2);
    expect(layout.segments.map((s) => [s.startColumn, s.columnSpan])).toEqual([[1, 3], [4, 3]]);
});
it("includes holidays in lanes/overflow without a persisted user row", () => {
    const dates = week("2026-08-09");
    const holidays = monthLayoutItems(calendarDisplayItems([], dates[0], dates[6]));
    expect(layoutCalendarWeek(dates, holidays, 3).segments.map((s) => s.title)).toEqual(["National Day", "National Day (Observed)"]);
    const busy = [0, 1, 2].map((i) => item({ occurrenceKey: `busy${i}`, startDate: dates[0], endDate: dates[6] }));
    const layout = layoutCalendarWeek(dates, [...busy, ...holidays], 3);
    expect(layout.overflow.slice(0, 2)).toEqual([1, 1]);
});
it.each(["pink", "orange", "yellow", "green", "lightBlue", "darkBlue"] as const)("uses a readable foreground for the existing %s token", (key) => {
    const foreground = getReadableTextColor(Colors[key], Colors.white, Colors.black);
    expect(getContrastRatio(foreground, Colors[key])).toBeGreaterThanOrEqual(4.5);
});
it("validates week shape and supports zero visible lanes", () => {
    expect(() => layoutCalendarWeek([], [], 3)).toThrow();
    expect(() => layoutCalendarWeek(week(), [], -1)).toThrow();
    expect(layoutCalendarWeek(week(), [item()], 0).overflow[1]).toBe(1);
});
