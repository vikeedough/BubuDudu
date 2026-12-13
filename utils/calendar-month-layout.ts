import { addDays, occurrenceEnd, occurrenceStart } from "@/utils/calendar";

import type { CalendarColour } from "@/types/calendar";
import type { CalendarDisplayItem } from "@/utils/calendar-display";

export type MonthLayoutItem = {
    occurrenceKey: string; title: string; colorKey: CalendarColour;
    startDate: string; endDate: string; isAllDay: boolean; startTime: string;
};
export type MonthEventSegment = {
    occurrenceKey: string; title: string; colorKey: CalendarColour;
    startColumn: number; columnSpan: number; lane: number;
    continuesBefore: boolean; continuesAfter: boolean;
};
export type MonthWeekLayout = {
    dates: string[]; segments: MonthEventSegment[]; eventCounts: number[]; overflow: number[];
};

export function monthLayoutItems(items: CalendarDisplayItem[]): MonthLayoutItem[] {
    return items.map((item) => item.kind === "holiday" ? {
        occurrenceKey: item.key, title: item.title, colorKey: item.colour,
        startDate: item.holiday.date, endDate: item.holiday.date, isAllDay: true, startTime: "",
    } : {
        occurrenceKey: item.key, title: item.title, colorKey: item.colour,
        startDate: occurrenceStart(item.occurrence), endDate: occurrenceEnd(item.occurrence),
        isAllDay: item.occurrence.is_all_day, startTime: item.occurrence.starts_at ?? "",
    });
}

function compareItems(a: MonthLayoutItem, b: MonthLayoutItem) {
    return Number(b.startDate !== b.endDate) - Number(a.startDate !== a.endDate)
        || Number(b.isAllDay) - Number(a.isAllDay)
        || a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime)
        || a.title.localeCompare(b.title) || a.occurrenceKey.localeCompare(b.occurrenceKey);
}

// A segment is either visible for its entire weekly span or hidden for that
// span. It is never split into independent daily chips to fill lane holes.
export function layoutCalendarWeek(dates: readonly string[], items: readonly MonthLayoutItem[], maxLanes: number,
    preferredLanes: ReadonlyMap<string, number> = new Map()): MonthWeekLayout {
    if (dates.length !== 7 || dates.some((date, i) => date !== addDays(dates[0], i))) throw new Error("A Calendar week requires seven consecutive dates.");
    if (!Number.isInteger(maxLanes) || maxLanes < 0) throw new Error("Invalid Calendar lane count.");
    const unique = [...new Map(items.map((item) => [item.occurrenceKey, item])).values()]
        .filter((item) => item.startDate <= dates[6] && item.endDate >= dates[0]).sort(compareItems);
    const occupied = Array.from({ length: maxLanes }, () => Array<boolean>(7).fill(false));
    const eventCounts = Array<number>(7).fill(0);
    const segments: MonthEventSegment[] = [];
    for (const item of unique) {
        const startColumn = dates.findIndex((date) => date >= item.startDate);
        let last = 6;
        while (dates[last] > item.endDate) last--;
        const columns = Array.from({ length: last - startColumn + 1 }, (_, i) => startColumn + i);
        for (const column of columns) eventCounts[column]++;
        const available = (lane: number) => lane >= 0 && lane < maxLanes && columns.every((column) => !occupied[lane][column]);
        const preferred = preferredLanes.get(item.occurrenceKey) ?? -1;
        const lane = available(preferred) ? preferred : occupied.findIndex((_, lane) => available(lane));
        if (lane < 0) continue;
        for (const column of columns) occupied[lane][column] = true;
        segments.push({ occurrenceKey: item.occurrenceKey, title: item.title, colorKey: item.colorKey,
            startColumn, columnSpan: columns.length, lane,
            continuesBefore: item.startDate < dates[0], continuesAfter: item.endDate > dates[6] });
    }
    const week = { dates: [...dates], segments, eventCounts, overflow: [] as number[] };
    week.overflow = monthWeekOverflow(week, maxLanes);
    return week;
}

export function monthWeekOverflow(week: MonthWeekLayout, visibleLanes: number): number[] {
    return week.eventCounts.map((count, column) => count - week.segments.filter((segment) => segment.lane < visibleLanes
        && segment.startColumn <= column && segment.startColumn + segment.columnSpan > column).length);
}

export function layoutCalendarWeeks(from: string, items: readonly MonthLayoutItem[], maxLanes: number, weekCount = 6): MonthWeekLayout[] {
    const weeks: MonthWeekLayout[] = [];
    let preferred = new Map<string, number>();
    for (let week = 0; week < weekCount; week++) {
        const dates = Array.from({ length: 7 }, (_, i) => addDays(from, week * 7 + i));
        const layout = layoutCalendarWeek(dates, items, maxLanes, preferred);
        weeks.push(layout);
        preferred = new Map(layout.segments.map((segment) => [segment.occurrenceKey, segment.lane]));
    }
    return weeks;
}
