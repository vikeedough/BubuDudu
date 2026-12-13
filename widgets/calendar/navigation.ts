import { addDays } from "@/utils/calendar";

export type WidgetCoverage = { first: string; last: string };
export type WidgetRange = { from: string; to: string };
export const shiftMonth = (month: string, delta: number) => {
    const first = new Date(month + "-01T00:00:00Z");
    first.setUTCMonth(first.getUTCMonth() + delta);
    return first.toISOString().slice(0, 7);
};

export function widgetCoverage(today: string, radius = 12): WidgetCoverage {
    const month = today.slice(0, 7);
    return { first: shiftMonth(month, -radius), last: shiftMonth(month, radius) };
}

export function gridStart(month: string) {
    const first = month + "-01";
    return addDays(first, -new Date(first + "T00:00:00Z").getUTCDay());
}

export function widgetBounds({ first, last }: WidgetCoverage): WidgetRange {
    const end = addDays(shiftMonth(last, 1) + "-01", -1);
    return { from: gridStart(first), to: addDays(end, 6 - new Date(end + "T00:00:00Z").getUTCDay()) };
}

// Match the app's exact current 42-day cache key first. Work outwards
// from that window in pairs, respecting the RPC's to - from <= 93 limit.
export function widgetRanges(today: string) {
    const bounds = widgetBounds(widgetCoverage(today));
    let from = gridStart(today.slice(0, 7)), to = addDays(from, 41);
    const ranges: WidgetRange[] = [{ from, to }];
    while (from > bounds.from || to < bounds.to) {
        if (from > bounds.from) {
            const end = addDays(from, -1);
            from = addDays(end, -93);
            if (from < bounds.from) from = bounds.from;
            ranges.push({ from, to: end });
        }
        if (to < bounds.to) {
            const start = addDays(to, 1);
            to = addDays(start, 93);
            if (to > bounds.to) to = bounds.to;
            ranges.push({ from: start, to });
        }
    }
    return ranges;
}

export function isCovered(month: string, coverage?: WidgetCoverage | null) {
    return !!coverage && month >= coverage.first && month <= coverage.last;
}

// Absence of a pinned month is follow-current mode, including at midnight.
export function navigateMonth(pinned: string | null, current: string, action: string | undefined, coverage: WidgetCoverage | null) {
    if (action === "CURRENT_MONTH") return null;
    if (action !== "PREVIOUS_MONTH" && action !== "NEXT_MONTH") return pinned;
    const next = shiftMonth(pinned ?? current, action === "NEXT_MONTH" ? 1 : -1);
    return isCovered(next, coverage) ? next : pinned;
}
