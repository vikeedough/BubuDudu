import WidgetNative from "@/modules/calendar-widget";
import { expandOccurrences } from "@/utils/calendar";
import { calendarWidgetTask } from "@/widgets/calendar/android-task";
import { CalendarWidget } from "@/widgets/calendar/CalendarWidget.android";
import { buildCalendarWidgetData, buildCalendarWidgetSnapshot } from "@/widgets/calendar/snapshot";

import { calendarTestEvent } from "../helpers/calendar";

import type { WidgetTaskHandlerProps } from "react-native-android-widget";

// Exercise the library's real RemoteViews tree converter, not a JSX mock.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildWidgetTree } = require("react-native-android-widget/lib/commonjs/api/build-widget-tree");
jest.mock("@/modules/calendar-widget", () => ({ __esModule: true, default: { getMonth: jest.fn(), setMonth: jest.fn(), getCalendarURL: () => "bubududu-dev://calendar-widget", getPayload: jest.fn(), scheduleMidnight: jest.fn() } }));

it.each([[160, 160, "Sun 9 August"], [320, 160, "August 2026"], [320, 350, "August 2026"]])("converts the %sx%s renderer into a native widget tree", (width, height, heading) => {
    const snapshot = buildCalendarWidgetSnapshot({ singaporeDate: "2026-08-09" });
    const tree = buildWidgetTree(<CalendarWidget snapshot={snapshot} width={width} height={height} calendarUrl="bubududu-dev://calendar-widget" />);
    const encoded = JSON.stringify(tree);
    expect(encoded).toContain(heading);
    expect(encoded).toContain("National Day");
    expect(encoded).toContain("OPEN_URI");
    expect(encoded).toContain("bubududu-dev://calendar-widget");
    if (width < 240) expect(encoded).toContain("Public holiday · All day");
    else expect(encoded).toContain('"text":"National Day"');
});
it("shows a safe signed-out native tree when no payload is available", async () => {
    (WidgetNative!.getPayload as jest.Mock).mockReturnValue(null);
    const renderWidget = jest.fn((element) => {
        const tree = JSON.stringify(buildWidgetTree(element));
        expect(tree).toContain("Open BubuDudu to view your calendar");
        expect(tree).toContain("bubududu-dev://calendar-widget");
    });
    await calendarWidgetTask({ widgetInfo: { widgetName: "BubuDuduCalendar", width: 160, height: 160 }, widgetAction: "WIDGET_ADDED", renderWidget } as unknown as WidgetTaskHandlerProps);
    expect(renderWidget).toHaveBeenCalledTimes(1);
    expect(WidgetNative!.scheduleMidnight).toHaveBeenCalled();
});
it("headless refresh recalculates Today from persisted minimal data at midnight", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T16:00:00Z"));
    try {
        const data = buildCalendarWidgetData([], "bubududu-dev://calendar-widget", true, new Date("2026-08-09T15:00:00Z"));
        (WidgetNative!.getPayload as jest.Mock).mockReturnValue(JSON.stringify(data));
        const renderWidget = jest.fn();
        await calendarWidgetTask({ widgetInfo: { widgetName: "BubuDuduCalendar", width: 160, height: 160 }, widgetAction: "WIDGET_UPDATE", renderWidget } as unknown as WidgetTaskHandlerProps);
        expect(renderWidget.mock.calls[0][0].props.snapshot.singaporeDate).toBe("2026-08-10");
        expect(renderWidget.mock.calls[0][0].props.snapshot.today[0].title).toBe("National Day (Observed)");
    } finally { jest.useRealTimers(); }
});

describe("persisted navigation", () => {
    const pins = new Map<number, string>();
    const renderWidget = jest.fn();
    const task = async (id: number, clickAction?: string, widgetAction: WidgetTaskHandlerProps["widgetAction"] = clickAction ? "WIDGET_CLICK" : "WIDGET_UPDATE") => {
        await calendarWidgetTask({ widgetInfo: { widgetName: "BubuDuduCalendar", widgetId: id, width: 360, height: widgetAction === "WIDGET_RESIZED" ? 280 : 480 },
            widgetAction, clickAction, renderWidget } as unknown as WidgetTaskHandlerProps);
        return renderWidget.mock.calls.at(-1)?.[0];
    };
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date("2026-12-31T15:59:59Z"));
        pins.clear(); renderWidget.mockClear();
        (WidgetNative!.getMonth as jest.Mock).mockImplementation((id) => pins.get(id) ?? null);
        (WidgetNative!.setMonth as jest.Mock).mockImplementation((id, month) => month ? pins.set(id, month) : pins.delete(id));
        const events = [calendarTestEvent({ title: "Holiday trip", start_date: "2027-01-01", end_date: "2027-01-04" }),
            ...Array.from({ length: 4 }, (_, i) => calendarTestEvent({ id: String(i), title: "Visit " + i, start_date: "2027-01-01", end_date: "2027-01-01" }))];
        const data = buildCalendarWidgetData(expandOccurrences(events, [], "2027-01-01", "2027-01-31"), "bubududu-dev://calendar-widget", true);
        (WidgetNative!.getPayload as jest.Mock).mockReturnValue(JSON.stringify(data));
    });
    afterEach(() => jest.useRealTimers());
    it("serializes repeated clicks, survives resize and refresh, and clears only the deleted instance", async () => {
        expect((await task(1)).props.snapshot.month.label).toBe("December 2026");
        await Promise.all(["NEXT_MONTH", "NEXT_MONTH", "PREVIOUS_MONTH"].map((action) => task(1, action)));
        expect(renderWidget.mock.calls.slice(1).map(([view]) => view.props.snapshot.month.label)).toEqual(["January 2027", "February 2027", "January 2027"]);
        expect((await task(1, undefined, "WIDGET_RESIZED")).props.snapshot.displayedMonth).toBe("2027-01");
        expect((await task(2)).props.snapshot.displayedMonth).toBe("2026-12");
        expect((await task(1, "PREVIOUS_MONTH")).props.snapshot.displayedMonth).toBe("2026-12");
        await task(2, "PREVIOUS_MONTH");
        await task(1, undefined, "WIDGET_DELETED");
        expect(pins.has(1)).toBe(false);
        expect(pins.get(2)).toBe("2026-11");
    });
    it("preserves pinned months through Singapore rollover until the heading resets follow mode", async () => {
        await task(1, "NEXT_MONTH"); await task(1, "NEXT_MONTH");
        jest.setSystemTime(new Date("2026-12-31T16:00:00Z"));
        expect((await task(1)).props.snapshot.month.days.some((day: { isToday: boolean }) => day.isToday)).toBe(false);
        expect((await task(1)).props.snapshot.displayedMonth).toBe("2027-02");
        expect((await task(2)).props.snapshot.displayedMonth).toBe("2027-01");
        const current = (await task(1, "CURRENT_MONTH")).props.snapshot;
        expect(current.month.label).toBe("January 2027");
        expect(current.today.map((e: { title: string }) => e.title)).toContain("New Year's Day");
        expect(current.month.days[5]).toMatchObject({ date: "2027-01-01", isToday: true });
        expect(pins.has(1)).toBe(false);
        jest.setSystemTime(new Date("2027-01-31T16:00:00Z"));
        expect((await task(1)).props.snapshot.displayedMonth).toBe("2027-02");
    });
    it("centres weekly spans, preserves day links and renders three lanes with exact overflow", async () => {
        const view = await task(3, "NEXT_MONTH");
        const tree = buildWidgetTree(view);
        expect(tree.props.clickAction).toBeUndefined();
        expect(tree.children[0].children.map((node: { props: { clickAction: string } }) => node.props.clickAction))
            .toEqual(["PREVIOUS_MONTH", "CURRENT_MONTH", "NEXT_MONTH"]);
        const encoded = JSON.stringify(tree);
        expect(encoded).toContain("January 2027");
        expect(encoded).toContain("2027-01-01, 6 events, 3 more");
        expect(encoded).toContain("bubududu-dev://calendar-widget?date=2027-01-04");
        expect(encoded).toContain('"text":"Sun"');
        expect(encoded).toContain('"text":"Visit 0"');
        expect(encoded).not.toContain('"text":"Visit 1"');
        expect(encoded).toContain("#F78C6A");
        type Node = { props: Record<string, unknown>; children?: Node[] };
        const flatten = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(flatten)];
        const nodes = flatten(tree);
        const titles = nodes.filter((node) => node.props.text === "Holiday trip");
        expect(titles).toHaveLength(2);
        for (const node of titles) expect(node.props).toMatchObject({ textAlign: "center", maxLines: 1, truncate: "END" });
        expect(nodes.find((node) => node.props.text === "Visit 0")!.props.textAlign).toBe("left");
        expect(nodes.filter((node) => node.props.clickAction === "OPEN_URI")).toHaveLength(43);
    });
    it("disables outward arrows and never renders an unavailable month as empty", async () => {
        pins.set(4, "2027-12");
        const tree = buildWidgetTree(await task(4, "NEXT_MONTH"));
        expect(tree.children[0].children[2].props.clickAction).toBeUndefined();
        expect(pins.get(4)).toBe("2027-12");
        pins.set(4, "2025-11");
        expect(JSON.stringify(buildWidgetTree(await task(4)))).toContain("Open BubuDudu to sync this month");
    });
});
