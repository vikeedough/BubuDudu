import { addDays, daysBetween, expandOccurrences } from "@/utils/calendar";
import { navigateMonth, widgetBounds, widgetCoverage, widgetRanges } from "@/widgets/calendar/navigation";
import { calendarWidgetPresentation } from "@/widgets/calendar/presentation";
import { buildCalendarWidgetData, buildCalendarWidgetSnapshot, savedCoverage, widgetItemsFromOccurrences, widgetItemTime } from "@/widgets/calendar/snapshot";

import { calendarTestEvent } from "../helpers/calendar";

import type { CalendarException } from "@/types/calendar";
import type { CalendarWidgetItem } from "@/widgets/calendar/snapshot";

const item = (patch: Partial<CalendarWidgetItem> = {}): CalendarWidgetItem => ({ id: "event:one", kind: "event", title: "Together", date: "2026-08-09", isAllDay: true, colorKey: "pink", ...patch });
it("sorts Today all-day first then times, and merges a holiday once", () => {
    const items = [item({ id: "late", isAllDay: false, startTime: "17:00", endTime: "18:00" }), item({ id: "early", isAllDay: false, startTime: "09:00", endTime: "10:00" }), item(), item()];
    const snapshot = buildCalendarWidgetSnapshot({ singaporeDate: "2026-08-09", items });
    expect(snapshot.today.map((i) => i.id)).toEqual(["holiday:2026-08-09:National Day", "event:one", "early", "late"]);
    expect(snapshot.month.days.find((d) => d.date === "2026-08-09")).toMatchObject({ isToday: true, colorKeys: ["orange", "pink"] });
    expect(widgetItemTime(snapshot.today[0])).toBe("Public holiday · All day");
    expect(widgetItemTime(items[2])).toBe("All day");
    expect(widgetItemTime(items[0])).toBe("17:00 – 18:00");
});
it("sorts upcoming by date then all-day then time, bounding it to 14 days", () => {
    const snapshot = buildCalendarWidgetSnapshot({ singaporeDate: "2026-10-01", items: [
        item({ id: "later-day", date: "2026-10-03" }), item({ id: "late", date: "2026-10-02", isAllDay: false, startTime: "17:00" }),
        item({ id: "all-day", date: "2026-10-02" }), item({ id: "early", date: "2026-10-02", isAllDay: false, startTime: "09:00" }),
        item({ id: "too-far", date: "2026-10-16" }), item({ id: "last", date: "2026-10-15" }),
    ] });
    expect(snapshot.upcoming.map((i) => i.id)).toEqual(["all-day", "early", "late", "later-day", "last"]);
});
it("provides empty/signed-out states and clears all private data from the payload", () => {
    expect(buildCalendarWidgetSnapshot({ singaporeDate: "2026-10-05" }).emptyText).toBe("No events planned!");
    const occurrences = expandOccurrences([calendarTestEvent()], [], "2026-08-01", "2026-08-31");
    const data = buildCalendarWidgetData(occurrences, "bubududu://calendar-widget", false, new Date("2026-08-08T18:00:00Z"));
    expect(data.items).toEqual([]); expect(data.holidays).toEqual([]);
    expect(data.coverage).toBeNull();
    expect(data.timeline).toEqual([]);
    const snapshot = buildCalendarWidgetSnapshot({ ...data, singaporeDate: "2026-08-09" });
    expect(snapshot.today).toEqual([]); expect(snapshot.upcoming).toEqual([]);
    expect(snapshot.month.days.every((day) => !day.colorKeys.length)).toBe(true);
    expect(snapshot.emptyText).toBe("Open BubuDudu to view your calendar");
    expect(JSON.stringify(data)).not.toContain("Together");
});
it("covers 25 whole months plus visible edge days in nine contiguous bounded requests", () => {
    for (let i = 1; i <= 12; i++) {
        const day = `2028-${String(i).padStart(2, "0")}-10`;
        const bounds = widgetBounds(widgetCoverage(day));
        const ranges = widgetRanges(day).sort((a, b) => a.from.localeCompare(b.from));
        expect(ranges).toHaveLength(9);
        expect(ranges[0].from).toBe(bounds.from);
        expect(ranges.at(-1)!.to).toBe(bounds.to);
        ranges.forEach(({ from, to }, index) => {
            expect(daysBetween(from, to)).toBeLessThanOrEqual(93);
            if (index) expect(addDays(ranges[index - 1].to, 1)).toBe(from);
        });
    }
    expect(widgetCoverage("2026-12-12")).toEqual({ first: "2025-12", last: "2027-12" });
});
it("distinguishes synchronized empty, unavailable, and old v1 data and guards both bounds", () => {
    const data = buildCalendarWidgetData([], "url", true, new Date("2026-12-31T15:59:59Z"));
    const legacy = { ...data, coverage: undefined, timeline: [{ snapshot: {} }] };
    expect(savedCoverage(legacy)).toEqual({ first: "2026-12", last: "2027-01" });
    expect(savedCoverage({ ...data, coverage: null })).toBeNull();
    expect(navigateMonth("2027-12", "2026-12", "NEXT_MONTH", data.coverage!)).toBe("2027-12");
    expect(navigateMonth("2025-12", "2026-12", "PREVIOUS_MONTH", data.coverage!)).toBe("2025-12");
    const snapshot = buildCalendarWidgetSnapshot({ ...data, holidays: [], singaporeDate: "2027-01-01" });
    expect(snapshot.available).toBe(true);
    expect(snapshot.today).toEqual([]);
    const unavailable = buildCalendarWidgetSnapshot({ ...data, singaporeDate: "2028-01-01" });
    expect(unavailable.available).toBe(false);
    expect(unavailable.emptyText).toContain("sync");
});
it("respects recurrence ends, cancellation and moved exceptions from the existing occurrence engine", () => {
    const event = calendarTestEvent({ start_date: "2026-10-01", end_date: "2026-10-01", recurrence_rule: "FREQ=DAILY", recurrence_end_date: "2026-10-03" });
    const cancelled: CalendarException = { ...event, id: "cancel", event_id: event.id, original_date: "2026-10-02", is_cancelled: true };
    const moved: CalendarException = { ...event, id: "move", event_id: event.id, original_date: "2026-10-03", start_date: "2026-10-05", end_date: "2026-10-05", is_cancelled: false };
    const occurrences = expandOccurrences([event], [cancelled, moved], "2026-10-01", "2026-10-31");
    const data = buildCalendarWidgetData(occurrences, "url", true, new Date("2026-10-01T00:00:00+08:00"));
    expect(data.items.map((i) => i.date)).toEqual(["2026-10-01", "2026-10-05"]);
    expect(JSON.stringify(data)).not.toContain("Private description");
    expect(Object.keys(data.items[0]).sort()).toEqual(["colorKey", "date", "endDate", "id", "isAllDay", "kind", "title"]);
});
it("clips multi-day timed/all-day occurrences to the bounded range and deduplicates overlapping caches", () => {
    const event = calendarTestEvent({ is_all_day: false, start_date: null, end_date: null, starts_at: "2026-09-30T15:00:00Z", ends_at: "2026-10-02T02:00:00Z" });
    const occurrences = expandOccurrences([event], [], "2026-10-01", "2026-10-02");
    const items = widgetItemsFromOccurrences([...occurrences, ...occurrences], "2026-10-01", "2026-10-02");
    expect(items).toHaveLength(1);
    const times = ["2026-10-01", "2026-10-02"].map((singaporeDate) => widgetItemTime(buildCalendarWidgetSnapshot({ items, singaporeDate }).today[0]));
    expect(times).toEqual(["00:00 – 24:00", "00:00 – 10:00"]);
});
it("reconstructs legacy per-day items and stores long occurrences only once", () => {
    const event = calendarTestEvent({ title: "Reservist", start_date: "2026-12-07", end_date: "2026-12-11" });
    const occurrences = expandOccurrences([event], [], "2026-12-01", "2026-12-31");
    const data = buildCalendarWidgetData(occurrences, "url", true, new Date("2026-12-07T00:00:00+08:00"));
    const snapshot = buildCalendarWidgetSnapshot({ ...data, singaporeDate: "2026-12-07" });
    const segment = snapshot.month.weeks![1].segments.find((s) => s.title === "Reservist");
    expect(segment).toMatchObject({ startColumn: 1, columnSpan: 5, lane: 0 });
    expect(data.items).toHaveLength(1);
    expect(data.timeline).toEqual([]);
    const items = Array.from({ length: 5 }, (_, i) => {
        const date = addDays("2026-12-07", i);
        return { ...data.items[0], id: data.items[0].id + ":" + date, endDate: undefined, date };
    });
    const legacy = buildCalendarWidgetSnapshot({ items, singaporeDate: "2026-12-07" });
    expect(legacy.month.weeks![1].segments.find((s) => s.title === "Reservist")).toEqual(segment);
    const signedOut = buildCalendarWidgetSnapshot({ items, singaporeDate: "2026-12-07", signedIn: false });
    expect(signedOut.month.weeks!.every((week) => week.segments.length === 0 && week.eventCounts.every((count) => count === 0))).toBe(true);
});
it("clips a long occurrence at the edge of the synchronized grid", () => {
    const occurrences = expandOccurrences([calendarTestEvent({ start_date: "2026-08-01", end_date: "2028-01-01" })], [], "2026-08-01", "2026-10-07");
    const data = buildCalendarWidgetData(occurrences, "url", true, new Date("2026-08-09T00:00:00+08:00"));
    expect(data.items[0].endDate).toBe(widgetBounds(data.coverage!).to);
    expect(buildCalendarWidgetSnapshot({ ...data, singaporeDate: "2027-09-08" }).today).toEqual([]);
});
it("shows spans across December and January and respects a truncated series and replacement", () => {
    const events = [calendarTestEvent({ start_date: "2026-12-30", end_date: "2027-01-02", title: "Trip" }),
        calendarTestEvent({ id: "old", start_date: "2026-12-30", end_date: "2026-12-30", recurrence_rule: "FREQ=DAILY", recurrence_end_date: "2026-12-31" }),
        calendarTestEvent({ id: "split", title: "Changed", start_date: "2027-01-01", end_date: "2027-01-01", recurrence_rule: "FREQ=DAILY", recurrence_end_date: "2027-01-02" })];
    const items = widgetItemsFromOccurrences(expandOccurrences(events, [], "2026-12-01", "2027-01-31"), "2026-12-01", "2027-01-31");
    const view = (displayedMonth: string) => buildCalendarWidgetSnapshot({ singaporeDate: "2027-02-11", displayedMonth, items });
    for (const month of ["2026-12", "2027-01"]) {
        const week = view(month).month.weeks!.find((w) => w.dates.includes("2027-01-01"))!;
        expect(week.segments.filter((s) => s.title === "Trip")).toEqual([expect.objectContaining({ columnSpan: 4 })]);
        expect(week.eventCounts[5]).toBe(3);
        expect(week.segments.map((s) => s.title)).toContain("New Year's Day");
        expect(week.segments.filter((s) => s.title === "Changed")).toHaveLength(2);
        expect(week.segments.filter((s) => s.title === "Together")).toHaveLength(2);
    }
});
it.each([[320, 150, 1], [320, 160, 1], [320, 280, 1], [320, 360, 2], [400, 500, 3]])("fits six weeks at %sx%s with %s lanes", (width, height, lanes) => {
    const snapshot = buildCalendarWidgetSnapshot({ singaporeDate: "2026-08-09" });
    const plan = calendarWidgetPresentation(snapshot, width, height);
    expect(plan.lanes).toBe(lanes);
    expect(plan.weeks).toHaveLength(6);
    const used = plan.weeks.length * plan.rowHeight + plan.padding * 2 + plan.header + plan.weekday;
    expect(used).toBeLessThanOrEqual(height);
    expect(height - used).toBeLessThan(6);
    if (!plan.dense) expect(1 + plan.dateHeight + plan.stride * lanes).toBeLessThanOrEqual(plan.rowHeight);
    if (height >= 360) {
        expect(plan.dateSize).toBeGreaterThanOrEqual(11);
        expect(plan.titleSize).toBeGreaterThanOrEqual(10);
    }
    expect(snapshot.dateLabel).toBe("Sun 9 August");
    expect(snapshot.month.label).toBe("August 2026");
});
it("uses five rows in December and fits an additional lane sooner", () => {
    const plan = calendarWidgetPresentation(buildCalendarWidgetSnapshot({ singaporeDate: "2026-12-12" }), 340, 400);
    expect(plan.weeks).toHaveLength(5);
    expect(plan.lanes).toBe(3);
});

it("keeps the date and titles inside each row throughout a launcher resize", () => {
    for (const singaporeDate of ["2026-08-09", "2026-12-12"]) {
        const snapshot = buildCalendarWidgetSnapshot({ singaporeDate });
        for (let height = 150; height <= 550; height++) {
            const plan = calendarWidgetPresentation(snapshot, 320, height);
            const bottom = plan.dense ? plan.titleHeight : plan.dateHeight + (plan.lanes - 1) * plan.stride + plan.titleHeight;
            expect(bottom + 1).toBeLessThanOrEqual(plan.rowHeight);
            expect(plan.titleHeight).toBeGreaterThanOrEqual(13);
        }
    }
});
it("keeps the compact widget payload bounded for a daily recurring series", () => {
    const now = new Date("2026-12-12T00:00:00+08:00");
    const { from, to } = widgetBounds(widgetCoverage("2026-12-12"));
    const event = calendarTestEvent({ start_date: from, end_date: addDays(from, 2), recurrence_rule: "FREQ=DAILY" });
    const expanded = expandOccurrences([event], [], from, to);
    const data = buildCalendarWidgetData([...expanded, ...expanded], "url", true, now);
    expect(data.items).toHaveLength(daysBetween(from, to) + 1);
    expect(JSON.stringify(data).length).toBeLessThan(150000);
    expect(data.timeline).toHaveLength(0);
});
