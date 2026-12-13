import { FlexWidget, OverlapWidget, TextWidget } from "react-native-android-widget";

import { Colors } from "@/constants/colors";
import { monthWeekOverflow } from "@/utils/calendar-month-layout";
import { getReadableTextColor } from "@/utils/colors";

import { calendarWidgetPresentation } from "./presentation";
import { widgetItemTime } from "./snapshot";

import type { CalendarWidgetSnapshot } from "./snapshot";
import type { TextWidgetStyle } from "react-native-android-widget";

const text: TextWidgetStyle = { color: Colors.darkGreenText as `#${string}`, fontFamily: "Raleway-Regular", fontSize: 12 };
const bold: TextWidgetStyle = { ...text, fontFamily: "Raleway-Bold", fontWeight: "bold" };
const color = (key: keyof typeof Colors) => Colors[key] as `#${string}`;
const foreground = (key: keyof typeof Colors) => getReadableTextColor(Colors[key], Colors.white, Colors.black) as `#${string}`;
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function CalendarWidget({ snapshot, width, height, calendarUrl }: { snapshot: CalendarWidgetSnapshot; width: number; height: number; calendarUrl: string }) {
    const plan = calendarWidgetPresentation(snapshot, width, height);
    const { size, weeks, padding, lanes, dense, rowHeight, header, dateHeight, titleHeight, titleSize } = plan;
    const cellWidth = Math.floor((width - padding * 2) / 7);
    const gridWidth = cellWidth * 7;
    const surface = { width: "match_parent", height: "match_parent", padding, borderRadius: 16, backgroundColor: color("backgroundPink"), overflow: "hidden" } as const;
    const open = (date?: string) => ({ clickAction: "OPEN_URI", clickActionData: { uri: date ? `${calendarUrl}?date=${date}` : calendarUrl } });
    if (!snapshot.signedIn || size === "small") return <FlexWidget style={surface} {...open()} accessibilityLabel="Open BubuDudu Calendar">
        <TextWidget text={size === "small" ? snapshot.dateLabel : snapshot.month.label} style={{ ...bold, fontSize: 14, marginBottom: 8 }} truncate="END" maxLines={1} />
        {snapshot.today.length ? snapshot.today.slice(0, plan.todayLimit).map((item) =>
            <FlexWidget key={item.id} style={{ flexDirection: "row", alignItems: "center", marginTop: 5, width: "match_parent" }}
                {...open(item.date)} accessibilityLabel={`${item.title}, ${widgetItemTime(item)}`}>
                <FlexWidget style={{ width: 4, height: 26, backgroundColor: color(item.colorKey), borderRadius: 2, marginRight: 6 }} />
                <FlexWidget style={{ flex: 1 }}>
                    <TextWidget text={item.title} style={bold} truncate="END" maxLines={1} />
                    <TextWidget text={widgetItemTime(item)} style={{ ...text, fontSize: 10, color: color("brownText") }} truncate="END" maxLines={1} />
                </FlexWidget>
            </FlexWidget>) : <TextWidget text={snapshot.emptyText} style={{ ...text, marginTop: 6 }} maxLines={3} truncate="END" />}
    </FlexWidget>;

    const arrow = (previous: boolean) => {
        const enabled = previous ? snapshot.canGoBack : snapshot.canGoForward;
        return <TextWidget text={previous ? "‹" : "›"} allowFontScaling={false}
            style={{ ...bold, width: 42, height: header, textAlign: "center", fontSize: header < 30 ? 19 : 23, color: color(enabled ? "darkGreenText" : "gray") }}
            accessibilityLabel={previous ? "Previous month" : "Next month"}
            clickAction={enabled ? previous ? "PREVIOUS_MONTH" : "NEXT_MONTH" : undefined} />;
    };
    // The monthly root has no click action. Only content below the header opens the app.
    return <FlexWidget style={{ ...surface, alignItems: "center" }}>
        <FlexWidget style={{ flexDirection: "row", width: gridWidth, height: header }}>
            {arrow(true)}
            <TextWidget text={snapshot.month.label} clickAction="CURRENT_MONTH" accessibilityLabel="Return to current month"
                style={{ ...bold, width: gridWidth - 84, height: header, fontSize: size === "large" && width >= 280 ? 18 : 14, textAlign: "center" }}
                allowFontScaling={false} truncate="END" maxLines={1} />
            {arrow(false)}
        </FlexWidget>
        {!snapshot.available ? <TextWidget {...open()} text="Open BubuDudu to sync this month" style={{ ...text, width: gridWidth, textAlign: "center", marginTop: 8 }} /> :
            <FlexWidget style={{ width: gridWidth }}>
                <FlexWidget {...open()} style={{ flexDirection: "row", height: plan.weekday }}>
                    {weekdays.map((day) => <TextWidget key={day} text={day} allowFontScaling={false}
                        style={{ ...bold, width: cellWidth, height: plan.weekday, textAlign: "center", fontSize: plan.weekday === 14 ? 10 : 12 }} />)}
                </FlexWidget>
                {weeks.map((week, index) => {
                    const overflow = monthWeekOverflow(week, lanes);
                    return <OverlapWidget key={week.dates[0]} style={{ width: gridWidth, height: rowHeight }}>
                        {index > 0 && <FlexWidget style={{ width: gridWidth, height: 1, backgroundColor: `${Colors.darkGreenText}26` as `#${string}` }} />}
                        <FlexWidget style={{ flexDirection: "row", marginTop: 1, height: rowHeight - 1 }}>{week.dates.map((date, column) => {
                            const day = snapshot.month.days[index * 7 + column];
                            const visible = week.segments.filter((s) => s.lane < lanes && column >= s.startColumn && column < s.startColumn + s.columnSpan);
                            const hidden = overflow[column];
                            const chip = dense && visible[0];
                            const dateWidth = chip ? 14 : cellWidth;
                            const count = hidden ? `+${hidden}` : "";
                            const badgeWidth = hidden ? 3 + count.length * 6 : 1;
                            return <FlexWidget key={date} style={{ width: cellWidth, height: rowHeight - 1, flexDirection: dense ? "row" : "column",
                                alignItems: "center", borderRadius: 5, ...(day.isToday ? { backgroundColor: color("yellow") } : {}) }}
                                {...open(date)} accessibilityLabel={`${date}, ${week.eventCounts[column]} events, ${hidden} more. ${visible.map((item) => item.title).join(", ")}`}>
                                <TextWidget text={String(day.day) + (!chip && hidden ? " " + count : "")} allowFontScaling={false} maxLines={1}
                                    style={{ ...bold, width: dateWidth, height: dateHeight, fontSize: chip || hidden ? 10 : plan.dateSize,
                                        textAlign: "center", color: color(day.inMonth ? "darkGreenText" : "gray") }} />
                                {chip && <TextWidget text={chip.title} truncate="END" maxLines={1} allowFontScaling={false}
                                    style={{ ...text, fontSize: 10, height: Math.min(16, titleHeight), width: Math.max(1, cellWidth - dateWidth - badgeWidth),
                                        borderRadius: 3, backgroundColor: color(chip.colorKey), color: foreground(chip.colorKey), paddingHorizontal: 1 }} />}
                                {chip && !!hidden && <TextWidget text={count} allowFontScaling={false} style={{ ...bold, fontSize: 9, width: badgeWidth, textAlign: "center" }} maxLines={1} />}
                            </FlexWidget>;
                        })}</FlexWidget>
                        {/* The library overlays only clickable views on the bitmap. Full-height day targets above own every bar portion. */}
                        {!dense && week.segments.filter((segment) => segment.lane < lanes).map((segment) => {
                            const multi = segment.columnSpan > 1 || segment.continuesBefore || segment.continuesAfter;
                            const spanWidth = segment.columnSpan * cellWidth - 2;
                            return <FlexWidget key={segment.occurrenceKey} style={{ width: spanWidth, height: titleHeight,
                                marginLeft: segment.startColumn * cellWidth + 1, marginTop: 1 + dateHeight + segment.lane * plan.stride,
                                borderRadius: 3, backgroundColor: color(segment.colorKey), justifyContent: "center", overflow: "hidden" }}>
                                <TextWidget text={segment.title} allowFontScaling={false} style={{ ...text, width: spanWidth, fontSize: titleSize,
                                    color: foreground(segment.colorKey), paddingHorizontal: 2, textAlign: multi ? "center" : "left" }} truncate="END" maxLines={1} />
                            </FlexWidget>;
                        })}
                    </OverlapWidget>;
                })}
            </FlexWidget>}
    </FlexWidget>;
}
