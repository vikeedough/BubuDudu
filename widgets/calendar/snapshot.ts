import { isCalendarDate, singaporePublicHolidays } from "@/data/singaporePublicHolidays";
import { addDays, dateInSingapore, occurrenceEnd, occurrenceStart, timeInSingapore } from "@/utils/calendar";
import { HOLIDAY_COLOUR } from "@/utils/calendar-display";
import { layoutCalendarWeeks } from "@/utils/calendar-month-layout";

import { gridStart, isCovered, shiftMonth, widgetBounds, widgetCoverage } from "./navigation";

import type { WidgetCoverage } from "./navigation";
import type { CalendarColour, CalendarOccurrence } from "@/types/calendar";
import type { MonthLayoutItem, MonthWeekLayout } from "@/utils/calendar-month-layout";

export type CalendarWidgetItem = {
    id: string; kind: "event" | "holiday"; title: string; date: string;
    isAllDay: boolean; startTime?: string; endTime?: string; colorKey: CalendarColour;
    occurrenceKey?: string; startDate?: string; endDate?: string;
};
export type CalendarWidgetDay = { date: string; day: number; inMonth: boolean; isToday: boolean; colorKeys: CalendarColour[] };
export type CalendarWidgetSnapshot = {
    generatedAt: string; singaporeDate: string; dateLabel: string; signedIn: boolean;
    month: { year: number; month: number; label: string; days: CalendarWidgetDay[]; weeks?: MonthWeekLayout[] };
    displayedMonth: string; available: boolean; todayAvailable: boolean;
    canGoBack: boolean; canGoForward: boolean;
    today: CalendarWidgetItem[]; upcoming: CalendarWidgetItem[]; emptyText: string;
};
// This is the complete widget-visible payload. No masters, descriptions,
// exceptions, account IDs, tokens, Supabase URLs or credentials cross the bridge.
export type CalendarWidgetData = {
    schemaVersion: 1; signedIn: boolean; generatedAt: string; calendarUrl: string;
    items: CalendarWidgetItem[]; holidays: CalendarWidgetItem[];
    coverage?: WidgetCoverage | null;
    timeline: unknown[]; // Old v1 timelines are accepted. Native clocks now generate entries locally.
};

export const holidayWidgetItems: CalendarWidgetItem[] = singaporePublicHolidays.map((h) => ({
    id: `holiday:${h.date}:${h.name}`, kind: "holiday", title: h.name, date: h.date, isAllDay: true, colorKey: HOLIDAY_COLOUR,
}));

// Store each expanded occurrence once, even across a batch/month boundary.
export function widgetItemsFromOccurrences(occurrences: CalendarOccurrence[], from: string, to: string): CalendarWidgetItem[] {
    const items = new Map<string, CalendarWidgetItem>();
    for (const event of occurrences) {
        const start = occurrenceStart(event), end = occurrenceEnd(event);
        if (end < from || start > to || items.has(event.key)) continue;
        items.set(event.key, { id: event.key, kind: "event", title: event.title, date: start < from ? from : start,
            isAllDay: event.is_all_day, endDate: end > to ? to : end, colorKey: event.colour,
            ...(!event.is_all_day ? { startTime: start < from ? "00:00" : timeInSingapore(event.starts_at!),
                endTime: end > to ? "24:00" : timeInSingapore(event.ends_at!) } : {}) });
    }
    return [...items.values()];
}

function onDay(item: CalendarWidgetItem, date: string): CalendarWidgetItem {
    if (item.isAllDay) return { ...item, date };
    return { ...item, date, startTime: date === item.date ? item.startTime : "00:00",
        endTime: date === (item.endDate ?? item.date) ? item.endTime : "24:00" };
}

// Additive v1 compatibility: older stored per-day IDs end in :YYYY-MM-DD.
// Recover the logical key from that suffix, never from the title, so recurring
// overlapping occurrences and unrelated events remain distinct.
export function widgetMonthLayoutItems(items: readonly CalendarWidgetItem[]): MonthLayoutItem[] {
    const groups = new Map<string, MonthLayoutItem>();
    for (const item of items) {
        const key = item.occurrenceKey ?? (!item.endDate && item.kind === "event" && item.id.endsWith(":" + item.date) ? item.id.slice(0, -11) : item.id);
        const previous = groups.get(key);
        const startDate = item.startDate ?? item.date, endDate = item.endDate ?? item.date;
        if (!previous) groups.set(key, { occurrenceKey: key, title: item.title, colorKey: item.colorKey, startDate, endDate, isAllDay: item.isAllDay, startTime: item.startTime ?? "" });
        else {
            if (startDate < previous.startDate) { previous.startDate = startDate; previous.startTime = item.startTime ?? ""; }
            if (endDate > previous.endDate) previous.endDate = endDate;
        }
    }
    return [...groups.values()];
}

export function widgetMonthWeeks(snapshot: CalendarWidgetSnapshot, lanes = 3): MonthWeekLayout[] {
    return snapshot.month.weeks ?? layoutCalendarWeeks(snapshot.month.days[0].date,
        widgetMonthLayoutItems([...snapshot.today, ...snapshot.upcoming]), lanes);
}

function sortItems(a: CalendarWidgetItem, b: CalendarWidgetItem) {
    return a.date.localeCompare(b.date) || Number(b.isAllDay) - Number(a.isAllDay) || (a.startTime ?? "").localeCompare(b.startTime ?? "") || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}
export function widgetItemTime(item: CalendarWidgetItem) {
    return item.kind === "holiday" ? "Public holiday · All day" : item.isAllDay ? "All day" : `${item.startTime} – ${item.endTime}`;
}

export function savedCoverage(data: CalendarWidgetData | null): WidgetCoverage | null {
    if (!data?.signedIn) return null;
    if (data.coverage !== undefined) return data.coverage;
    // Legacy v1 queried through the end of next month plus a week.
    if (!data.timeline?.length || !Number.isFinite(Date.parse(data.generatedAt))) return null;
    const first = dateInSingapore(data.generatedAt).slice(0, 7);
    return { first, last: shiftMonth(first, 1) };
}

export function buildCalendarWidgetSnapshot({ items = [], holidays = holidayWidgetItems, singaporeDate, generatedAt = new Date().toISOString(),
    signedIn = true, displayedMonth = singaporeDate.slice(0, 7), coverage = widgetCoverage(singaporeDate) }: {
    items?: CalendarWidgetItem[]; holidays?: CalendarWidgetItem[]; singaporeDate: string; generatedAt?: string; signedIn?: boolean;
    displayedMonth?: string; coverage?: WidgetCoverage | null;
}): CalendarWidgetSnapshot {
    if (!isCalendarDate(singaporeDate) || !isCalendarDate(displayedMonth + "-01")) throw new Error("Invalid Singapore widget date.");
    const first = displayedMonth + "-01", from = gridStart(displayedMonth), to = addDays(from, 41);
    const available = signedIn && isCovered(displayedMonth, coverage);
    const todayAvailable = signedIn && isCovered(singaporeDate.slice(0, 7), coverage);
    const until = addDays(singaporeDate, 14);
    const grid: CalendarWidgetItem[] = [], today: CalendarWidgetItem[] = [], upcoming: CalendarWidgetItem[] = [];
    const seen = new Set<string>();
    if (signedIn) for (const item of [...items, ...holidays]) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const end = item.endDate ?? item.date;
        if (available && item.date <= to && end >= from) grid.push(item);
        // Legacy records are already split by day even when carrying span metadata.
        const lastDay = item.occurrenceKey ? item.date : end;
        if (!todayAvailable || lastDay < singaporeDate || item.date > until) continue;
        for (let day = item.date < singaporeDate ? singaporeDate : item.date; day <= lastDay && day <= until; day = addDays(day, 1)) {
            (day === singaporeDate ? today : upcoming).push(onDay(item, day));
        }
    }
    const spans = widgetMonthLayoutItems(grid.sort(sortItems));
    const days = Array.from({ length: 42 }, (_, i) => {
        const date = addDays(from, i);
        return { date, day: Number(date.slice(8)), inMonth: date.startsWith(displayedMonth), isToday: date === singaporeDate,
            colorKeys: [...new Set(spans.filter((item) => item.startDate <= date && item.endDate >= date).map((item) => item.colorKey))] };
    });
    const date = new Date(singaporeDate + "T00:00:00Z");
    return { generatedAt, singaporeDate, signedIn, displayedMonth, available, todayAvailable,
        canGoBack: isCovered(shiftMonth(displayedMonth, -1), coverage), canGoForward: isCovered(shiftMonth(displayedMonth, 1), coverage),
        dateLabel: date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }),
        month: { year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)),
            label: new Date(first + "T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }), days,
            weeks: layoutCalendarWeeks(from, spans, 3) },
        today: today.sort(sortItems), upcoming: upcoming.sort(sortItems),
        emptyText: !signedIn ? "Open BubuDudu to view your calendar" : todayAvailable ? "No events planned!" : "Open BubuDudu to sync" };
}

export function buildCalendarWidgetData(occurrences: CalendarOccurrence[], calendarUrl: string, signedIn: boolean, now = new Date(),
    coverage: WidgetCoverage | null = widgetCoverage(dateInSingapore(now))): CalendarWidgetData {
    const bounds = signedIn && coverage ? widgetBounds(coverage) : null;
    return { schemaVersion: 1, signedIn, generatedAt: now.toISOString(), calendarUrl, coverage: signedIn ? coverage : null,
        items: bounds ? widgetItemsFromOccurrences(occurrences, bounds.from, bounds.to) : [],
        holidays: bounds ? holidayWidgetItems : [], timeline: [] };
}
