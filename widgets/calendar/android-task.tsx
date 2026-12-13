import WidgetNative from "@/modules/calendar-widget";
import { dateInSingapore } from "@/utils/calendar";

import { CalendarWidget } from "./CalendarWidget.android";
import { navigateMonth } from "./navigation";
import { buildCalendarWidgetSnapshot, savedCoverage } from "./snapshot";

import type { CalendarWidgetData } from "./snapshot";
import type { WidgetInfo, WidgetTaskHandlerProps } from "react-native-android-widget";

export function readWidgetData(): CalendarWidgetData | null {
    try {
        const payload = WidgetNative?.getPayload();
        const data = payload ? JSON.parse(payload) : null;
        return data?.schemaVersion === 1 && Array.isArray(data.items) && Array.isArray(data.holidays) ? data : null;
    } catch { return null; }
}

// The library uses one React host. Serialize foreground draws and headless
// tasks so a pending async update-by-ID cannot overwrite a more recent click.
let draws = Promise.resolve();
export function queueWidgetDraw(draw: () => void | Promise<void>) {
    draws = draws.catch(() => {}).then(draw);
    return draws;
}

export function renderCalendarWidget({ widgetId, width, height }: WidgetInfo, action?: string) {
    const data = readWidgetData();
    const coverage = savedCoverage(data);
    const singaporeDate = dateInSingapore();
    const saved = WidgetNative?.getMonth?.(widgetId);
    const pinned = saved && /^\d{4}-(0[1-9]|1[0-2])$/.test(saved) ? saved : null;
    const month = data?.signedIn ? navigateMonth(pinned, singaporeDate.slice(0, 7), action, coverage) : null;
    if (month !== pinned) WidgetNative?.setMonth?.(widgetId, month);
    const snapshot = buildCalendarWidgetSnapshot({ items: data?.items, holidays: data?.holidays, coverage,
        signedIn: data?.signedIn ?? false, generatedAt: data?.generatedAt, singaporeDate, displayedMonth: month ?? undefined });
    return <CalendarWidget snapshot={snapshot} width={width} height={height}
        calendarUrl={data?.calendarUrl ?? WidgetNative?.getCalendarURL?.() ?? "bubududu://calendar-widget"} />;
}

export async function calendarWidgetTask({ widgetInfo, widgetAction, clickAction, renderWidget }: WidgetTaskHandlerProps) {
    if (widgetInfo.widgetName !== "BubuDuduCalendar") return;
    await queueWidgetDraw(() => {
        if (widgetAction === "WIDGET_DELETED") {
            WidgetNative?.setMonth?.(widgetInfo.widgetId, null);
            return;
        }
        renderWidget(renderCalendarWidget(widgetInfo, widgetAction === "WIDGET_CLICK" ? clickAction : undefined));
        if (widgetAction !== "WIDGET_CLICK") WidgetNative?.scheduleMidnight();
    });
}
