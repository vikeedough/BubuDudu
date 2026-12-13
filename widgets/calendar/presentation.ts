import { widgetMonthWeeks } from "./snapshot";

import type { CalendarWidgetSnapshot } from "./snapshot";

export function calendarWidgetPresentation(snapshot: CalendarWidgetSnapshot, width: number, height: number) {
    const size = width < 240 || height < 150 ? "small" : height >= 300 ? "large" : "medium";
    const padding = size === "small" ? 12 : height < 190 ? 4 : 7;
    const weeks = widgetMonthWeeks(snapshot).filter((week) => week.dates.some((date) => date.startsWith(snapshot.displayedMonth)));
    const todayLimit = height >= 140 ? 2 : 1;
    const header = height < 190 ? 26 : height < 300 ? 32 : 38;
    const weekday = height < 190 ? 14 : 18;
    const rowHeight = Math.floor((height - padding * 2 - header - weekday) / weeks.length);
    // Reserve a separator and the date before dividing the remaining height.
    const dense = rowHeight < 31;
    const lanes = rowHeight >= 62 ? 3 : rowHeight >= 44 ? 2 : 1;
    const dateHeight = dense ? rowHeight - 1 : rowHeight >= 70 ? 20 : rowHeight >= 49 ? 17 : 15;
    const stride = dense ? 0 : Math.min(23, Math.floor((rowHeight - dateHeight - 1) / lanes));
    const titleHeight = dense ? rowHeight - 1 : stride - 1;
    const titleSize = titleHeight >= 18 ? 12 : titleHeight >= 15 ? 11 : 10;
    const dateSize = dateHeight >= 20 ? 14 : dateHeight >= 17 ? 12 : 11;
    return { size, padding, weeks, todayLimit, header, weekday, rowHeight, dense, lanes, dateHeight, stride, titleHeight, titleSize, dateSize };
}
