import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native";
import React from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import { fetchCalendar } from "@/api/endpoints/calendar";
import CalendarScreen from "@/app/(tabs)/(calendar)/calendar";
import MonthCalendar, { monthPageSlot, monthSwipeDirection, monthWindow, offsetMonth } from "@/components/calendar/MonthCalendar";
import { Colors } from "@/constants/colors";
import { calendarWindowKey } from "@/stores/CalendarStore";
import { setIsOnline } from "@/utils/offline/network";
import { getSpaceId } from "@/utils/secure-store";

import { pagerAnimation } from "../mocks/calendarPager";

import type { CalendarEvent, CalendarOccurrence } from "@/types/calendar";

type PanEvent = { translationX: number; translationY: number; velocityX: number };
const mockPan: Record<string, jest.Mock> = {};
const mockHandlers: { begin?: () => void; start?: () => void; update?: (e: PanEvent) => void; end?: (e: PanEvent, success: boolean) => void; finalize?: () => void } = {};
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock("react-native-reanimated", () => require("../mocks/calendarPager").reanimatedMock);
jest.mock("react-native-gesture-handler", () => ({
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ScrollView: require("react-native").ScrollView,
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    Gesture: { Native: () => ({ simultaneousWithExternalGesture: jest.fn() }), Pan: () => {
        for (const name of ["enabled", "maxPointers", "activeOffsetX", "failOffsetY"]) mockPan[name] = jest.fn(() => mockPan);
        for (const [method, key] of [["onBegin", "begin"], ["onStart", "start"], ["onUpdate", "update"], ["onEnd", "end"], ["onFinalize", "finalize"]] as const) {
            mockPan[method] = jest.fn((handler) => { mockHandlers[key] = handler; return mockPan; });
        }
        return mockPan;
    } },
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("@/assets/svgs/plus.svg", () => "SvgMock");
jest.mock("@/hooks/useAuthContext", () => ({ useAuthContext: () => ({ session: { user: { id: "member" } } }) }));
jest.mock("@/hooks/useCalendarRealtime", () => ({ useCalendarRealtime: jest.fn() }));
jest.mock("@/hooks/usePullToRefresh", () => ({ usePullToRefresh: () => ({ refreshing: false, onRefresh: jest.fn() }) }));
jest.mock("@/api/endpoints/calendar", () => ({ fetchCalendar: jest.fn().mockResolvedValue({ events: [], exceptions: [] }) }));
const mockState = { events: [] as CalendarEvent[], exceptions: [], loading: false, error: null, cache: {}, cacheVersion: 0, prefetch: jest.fn().mockResolvedValue(undefined), load: jest.fn(), refresh: jest.fn(), save: jest.fn(), remove: jest.fn(), clear: jest.fn() };
const mockUseCalendarStore = jest.fn();
jest.mock("@/stores/CalendarStore", () => ({ ...jest.requireActual("@/stores/CalendarStore"), useCalendarStore: () => mockUseCalendarStore() }));
const event: CalendarEvent = {
    id: "one", space_id: "space", created_by: "member", created_at: "", updated_at: "", deleted_at: null,
    title: "Plan", description: null, colour: "green", is_all_day: true, start_date: "2026-10-05", end_date: "2026-10-05",
    starts_at: null, ends_at: null, timezone: "Asia/Singapore", recurrence_rule: null, recurrence_end_date: null, reminder_days_before: null,
};
function measure(view: ReturnType<typeof render>, width = 320) {
    fireEvent(view.getByTestId("calendar-month-viewport"), "layout", { nativeEvent: { layout: { width } } });
}
function drag(x: number, y = 0, velocityX = 0, success = true) {
    const e = { translationX: x, translationY: y, velocityX };
    act(() => { mockHandlers.begin!(); mockHandlers.start!(); mockHandlers.update!(e); mockHandlers.end!(e, success); mockHandlers.finalize!(); });
}
beforeEach(() => { pagerAnimation.reset(); mockState.events = []; mockState.load.mockClear(); mockUseCalendarStore.mockReturnValue(mockState); });
it("prepares three equal-width clipped 42-day grids, preserving indicators and year boundaries", () => {
    const occurrence: CalendarOccurrence = { ...event, event_id: event.id, key: "one:2026-10-05", original_date: "2026-10-05", is_exception: false };
    const nextOccurrence: CalendarOccurrence = { ...occurrence, key: "next:2026-11-15", event_id: "next", original_date: "2026-11-15", start_date: "2026-11-15", end_date: "2026-11-15", colour: "pink" };
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[occurrence]} adjacentOccurrences={{ "2026-09": [], "2026-11": [nextOccurrence] }} onMonth={jest.fn()} onSelect={jest.fn()} />);
    measure(view);
    for (const month of ["2026-09", "2026-10", "2026-11"]) {
        const page = view.getByTestId(`calendar-month-page-${month}`, { includeHiddenElements: true });
        expect(within(page).getAllByLabelText(/^\d{4}-\d{2}-\d{2}, \d+ events$/, { includeHiddenElements: true })).toHaveLength(42);
        expect(StyleSheet.flatten(view.getByTestId(`calendar-page-slot-${month}`, { includeHiddenElements: true }).props.style).width).toBe(320);
    }
    expect(StyleSheet.flatten(view.getByTestId("calendar-month-viewport").props.style).overflow).toBe("hidden");
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    const cell = view.getByLabelText("2026-10-05, 1 events");
    expect(cell.props.accessibilityState.selected).toBe(true);
    expect(view.getByLabelText("Select 2026-10-05: Plan")).toBeTruthy();
    expect(view.getByTestId(`month-event-2026-10-2026-10-04-${occurrence.key}`).findAll((node: { props: { style?: StyleProp<ViewStyle> } }) => StyleSheet.flatten(node.props.style)?.backgroundColor === Colors.green).length).toBeGreaterThan(0);
    const nextCell = view.getByLabelText("2026-11-15, 1 events", { includeHiddenElements: true });
    expect(nextCell).toBeTruthy();
    expect(view.getByTestId(`month-event-2026-11-2026-11-15-${nextOccurrence.key}`, { includeHiddenElements: true }).findAll((node: { props: { style?: StyleProp<ViewStyle> } }) => StyleSheet.flatten(node.props.style)?.backgroundColor === Colors.pink).length).toBeGreaterThan(0);
    expect(offsetMonth("2027-01", -1)).toBe("2026-12"); expect(offsetMonth("2026-12", 1)).toBe("2027-01");
});
it("follows a held finger continuously before release without committing, and blocks arrows during pan", () => {
    const onMonth = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />);
    measure(view); act(() => { mockHandlers.begin!(); mockHandlers.start!(); });
    act(() => mockHandlers.update!({ translationX: 80, translationY: 1, velocityX: 0 }));
    expect(pagerAnimation.style().transform[0].translateX).toBe(-240);
    act(() => mockHandlers.update!({ translationX: 160, translationY: 2, velocityX: 0 }));
    expect(pagerAnimation.style().transform[0].translateX).toBe(-160);
    expect(onMonth).not.toHaveBeenCalled(); expect(pagerAnimation.completions).toHaveLength(0);
    fireEvent.press(view.getByLabelText("Next month")); expect(pagerAnimation.completions).toHaveLength(0);
    act(() => mockHandlers.finalize!()); act(() => pagerAnimation.finish());
    expect(onMonth).not.toHaveBeenCalled(); expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
});
it.each([[-160, 0, 1], [160, 0, -1], [-25, -700, 1], [25, 700, -1]])("commits x=%s v=%s once after completion", (x, velocity, direction) => {
    const onMonth = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />);
    measure(view); drag(x, 2, velocity); expect(onMonth).not.toHaveBeenCalled();
    const completion = pagerAnimation.completions[0];
    act(() => pagerAnimation.finish()); act(() => completion(true));
    expect(onMonth.mock.calls).toEqual([[direction]]);
    drag(x, 0, velocity); fireEvent.press(view.getByLabelText("Next month"));
    expect(pagerAnimation.completions).toHaveLength(0); expect(onMonth).toHaveBeenCalledTimes(1);
});
it.each([[50, 0, 0, true], [5, 0, 9999, true], [80, 100, 9999, true], [160, 0, 0, false]])("snap-back x=%s y=%s v=%s success=%s leaves selection unchanged", (x, y, v, success) => {
    const onMonth = jest.fn(), onSelect = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={onSelect} />);
    measure(view); drag(x, y, v, success); act(() => pagerAnimation.finish());
    expect(onMonth).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled();
    expect(view.getByLabelText("2026-10-05, 0 events").props.accessibilityState.selected).toBe(true);
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    expect(mockPan.activeOffsetX).toHaveBeenCalledWith([-16, 16]); expect(mockPan.failOffsetY).toHaveBeenCalledWith([-16, 16]);
});
it("commits arrows/swipes coherently, rejects rapid input, and rebuilds centered neighbors", async () => {
    jest.useFakeTimers(); jest.setSystemTime(new Date("2026-10-05T01:00:00Z"));
    (getSpaceId as jest.Mock).mockResolvedValue("space"); mockState.events = [event];
    const view = render(<CalendarScreen />);
    await waitFor(() => expect(view.getByLabelText("Add event")).not.toBeDisabled()); measure(view);
    expect(view.getByLabelText("Open Plan")).toBeTruthy(); const loads = mockState.load.mock.calls.length;
    const previews = (fetchCalendar as jest.Mock).mock.calls.length;
    drag(-160); expect(view.getByLabelText("Open Plan")).toBeTruthy(); expect(mockState.load).toHaveBeenCalledTimes(loads);
    expect(fetchCalendar).toHaveBeenCalledTimes(previews);
    drag(-160); fireEvent.press(view.getByLabelText("Next month")); expect(pagerAnimation.completions).toHaveLength(1);
    act(() => pagerAnimation.finish());
    expect(view.getByText("November 2026")).toBeTruthy();
    expect(view.getByLabelText("2026-11-01, 0 events").props.accessibilityState.selected).toBe(true);
    expect(view.getByText("Sunday, 1 November")).toBeTruthy(); expect(view.queryByLabelText("Open Plan")).toBeNull();
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    expect(view.getByTestId("calendar-month-page-2026-12", { includeHiddenElements: true })).toBeTruthy();
    expect(view.queryByTestId("calendar-month-page-2026-09", { includeHiddenElements: true })).toBeNull();
    drag(-160); act(() => pagerAnimation.finish()); expect(view.getByText("December 2026")).toBeTruthy();
    drag(160); act(() => pagerAnimation.finish()); expect(view.getByText("November 2026")).toBeTruthy();
    fireEvent.press(view.getByLabelText("Previous month")); expect(view.getByText("November 2026")).toBeTruthy();
    act(() => pagerAnimation.finish()); expect(view.getByText("October 2026")).toBeTruthy();
    fireEvent.press(view.getByLabelText("Next month")); act(() => pagerAnimation.finish()); expect(view.getByText("November 2026")).toBeTruthy();
    fireEvent.press(view.getByLabelText("2026-11-05, 0 events")); expect(view.getByLabelText("2026-11-05, 0 events").props.accessibilityState.selected).toBe(true);
    drag(30); act(() => pagerAnimation.finish()); expect(view.getByLabelText("2026-11-05, 0 events").props.accessibilityState.selected).toBe(true);
});
it.each([-160, 40])("recovers after an interrupted settle at x=%s and ignores its late callback", (x) => {
    const onMonth = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />);
    measure(view);
    drag(x);
    const stale = pagerAnimation.completions[0];
    act(() => pagerAnimation.finish(false));
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    drag(160);
    expect(pagerAnimation.completions).toHaveLength(1);
    act(() => { stale(false); stale(true); pagerAnimation.finish(); });
    expect(onMonth.mock.calls).toEqual([[-1]]);
});

it("keeps a native pan registered across commits and accepts the next swipe with the new month", () => {
    const onMonth = jest.fn();
    const page = (month: string) => <MonthCalendar month={month} selected={month + "-01"} occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />;
    const view = render(page("2026-10"));
    measure(view);
    const registered = { ...mockHandlers };
    drag(-160);
    act(() => pagerAnimation.finish());
    view.rerender(page("2026-11"));
    const e = { translationX: -150, translationY: 0, velocityX: 0 };
    act(() => { registered.begin!(); registered.start!(); registered.update!(e); registered.end!(e, true); registered.finalize!(); });
    act(() => pagerAnimation.finish());
    expect(onMonth.mock.calls).toEqual([[1], [1]]);
    expect(mockHandlers.end).toBe(registered.end);
});

it("recovers from failure before activation and cancellation without onEnd", () => {
    const onMonth = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />);
    measure(view);
    act(() => { mockHandlers.begin!(); mockHandlers.finalize!(); });
    expect(pagerAnimation.completions).toHaveLength(0);
    act(() => {
        mockHandlers.begin!(); mockHandlers.start!();
        mockHandlers.update!({ translationX: 160, translationY: 0, velocityX: 0 });
        mockHandlers.finalize!();
    });
    expect(pagerAnimation.completions).toHaveLength(1);
    act(() => pagerAnimation.finish());
    expect(onMonth).not.toHaveBeenCalled();
    drag(-160);
    act(() => pagerAnimation.finish());
    expect(onMonth.mock.calls).toEqual([[1]]);
});

it("recovers if a new pan begins after a drag lost its terminal callbacks", () => {
    const onMonth = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={jest.fn()} />);
    measure(view);
    act(() => {
        mockHandlers.begin!(); mockHandlers.start!();
        mockHandlers.update!({ translationX: -120, translationY: 0, velocityX: 0 });
    });
    drag(-160); // Only snap back the abandoned drag.
    act(() => pagerAnimation.finish());
    expect(onMonth).not.toHaveBeenCalled();
    drag(160);
    act(() => pagerAnimation.finish());
    expect(onMonth.mock.calls).toEqual([[-1]]);
});

it("rejects overlapping pans through settle, JS commit and UI reset, then accepts rapid reversals", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-05T01:00:00Z"));
    (getSpaceId as jest.Mock).mockResolvedValue("space");
    const view = render(<CalendarScreen />);
    await waitFor(() => expect(view.getByLabelText("Add event")).not.toBeDisabled());
    measure(view);
    const loads = mockState.load.mock.calls.length;
    pagerAnimation.deferJS = pagerAnimation.deferUI = true;
    let month = "2026-10";
    const e = { translationX: 160, translationY: 0, velocityX: 0 };
    for (const direction of [1, 1, 1, -1, -1, -1, 1, -1, 1, -1]) {
        drag(-160 * direction);
        drag(160 * direction); // Rejection and finalize must leave the first settle alone.
        expect(pagerAnimation.completions).toHaveLength(1);
        act(() => pagerAnimation.finish());
        drag(-160);
        expect(pagerAnimation.jsQueue).toHaveLength(1);
        expect(view.UNSAFE_getByType(MonthCalendar).props.month).toBe(month);
        const staleJS = pagerAnimation.jsQueue[0];
        act(() => pagerAnimation.flushJS());
        month = offsetMonth(month, direction);
        expect(view.UNSAFE_getByType(MonthCalendar).props).toMatchObject({ month, selected: month + "-01" });
        expect(pagerAnimation.uiQueue).toHaveLength(1);
        act(() => {
            mockHandlers.begin!(); // Touch down before the layout worklet, activate after.
            pagerAnimation.flushUI();
            mockHandlers.start!(); mockHandlers.update!(e); mockHandlers.end!(e, true); mockHandlers.finalize!();
            staleJS();
        });
        expect(pagerAnimation.completions).toHaveLength(0);
        expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    }
    expect(mockState.load).toHaveBeenCalledTimes(loads + 10);
    expect(view.getByText("Thursday, 1 October")).toBeTruthy();
    pagerAnimation.deferJS = pagerAnimation.deferUI = false;
    fireEvent.press(view.getByLabelText("Next month"));
    act(() => pagerAnimation.finish());
    expect(view.getByText("Sunday, 1 November")).toBeTruthy();
    drag(160);
    act(() => pagerAnimation.finish());
    expect(view.getByText("Thursday, 1 October")).toBeTruthy();
    jest.useRealTimers();
});

it("Today supersedes pending work even in the same month and stale resets cannot interrupt a later swipe", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-05T01:00:00Z"));
    (getSpaceId as jest.Mock).mockResolvedValue("space");
    mockState.events = [event];
    const view = render(<CalendarScreen />);
    await waitFor(() => expect(view.getByLabelText("Add event")).not.toBeDisabled());
    measure(view);
    const today = () => fireEvent.press(view.getByLabelText("Go to today"));
    pagerAnimation.deferJS = true;
    drag(-160);
    act(() => pagerAnimation.finish());
    today();
    act(() => pagerAnimation.flushJS());
    expect(view.getByLabelText("Open Plan")).toBeTruthy();
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    pagerAnimation.deferJS = false;
    pagerAnimation.deferUI = true;
    drag(-160);
    act(() => pagerAnimation.finish());
    const staleReset = pagerAnimation.uiQueue.shift()!;
    expect(view.getByText("November 2026")).toBeTruthy();
    today();
    act(() => pagerAnimation.flushUI());
    pagerAnimation.deferUI = false;
    drag(-160);
    act(() => { staleReset(); pagerAnimation.finish(); });
    expect(view.getByText("Sunday, 1 November")).toBeTruthy();
    drag(-160);
    today();
    act(() => pagerAnimation.finish());
    expect(view.getByLabelText("Open Plan")).toBeTruthy();
    drag(-160);
    act(() => pagerAnimation.finish());
    expect(view.getByText("Sunday, 1 November")).toBeTruthy();
    jest.useRealTimers();
});

it("ignores stale completion after external navigation, resize or unmount", () => {
    const onMonth = jest.fn(), onSelect = jest.fn();
    const view = render(<MonthCalendar month="2026-10" selected="2026-10-05" occurrences={[]} onMonth={onMonth} onSelect={onSelect} />);
    measure(view); drag(-160);
    view.rerender(<MonthCalendar month="2026-12" selected="2026-12-01" occurrences={[]} onMonth={onMonth} onSelect={onSelect} />);
    act(() => pagerAnimation.finish()); expect(onMonth).not.toHaveBeenCalled(); expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    drag(-160); measure(view, 400); act(() => pagerAnimation.finish()); expect(onMonth).not.toHaveBeenCalled();
    expect(pagerAnimation.style().transform[0].translateX).toBe(-400);
    drag(-200); view.unmount(); act(() => pagerAnimation.finish()); expect(onMonth).not.toHaveBeenCalled();
});
it.each(["swipe", "arrow"])("%s handoff retains the destination page and its pixels through delayed JS/UI commits", async (input) => {
    jest.useFakeTimers(); jest.setSystemTime(new Date("2026-10-05T01:00:00Z")); setIsOnline(true);
    (getSpaceId as jest.Mock).mockResolvedValue("space");
    const realStore = jest.requireActual<typeof import("@/stores/CalendarStore")>("@/stores/CalendarStore").useCalendarStore;
    realStore.getState().clear(); mockUseCalendarStore.mockImplementation(realStore);
    const october = { ...event, id: "october", title: "October first", start_date: "2026-10-01", end_date: "2026-10-01" };
    const november = { ...event, id: "november", title: "November first", start_date: "2026-11-01", end_date: "2026-11-01" };
    const fetchMock = fetchCalendar as jest.Mock;
    fetchMock.mockClear().mockResolvedValue({ events: [event, october, november], exceptions: [] });
    const rendered: { month: string; selected: string }[] = [];
    let view: ReturnType<typeof render> | undefined;
    view = render(<React.Profiler id="calendar" onRender={() => {
        if (view) {
            const { month, selected } = view.UNSAFE_getByType(MonthCalendar).props;
            rendered.push({ month, selected });
        }
    }}><CalendarScreen /></React.Profiler>);
    const screen = view;
    const window = monthWindow("2026-11");
    await waitFor(() => expect(realStore.getState().cache[calendarWindowKey("space", window.from, window.to)]).toBeDefined());
    measure(screen);
    expect(screen.getByLabelText("Open Plan")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3); // Current and both neighbors.
    const destination = screen.getByTestId("calendar-month-page-2026-11", { includeHiddenElements: true });
    const position = (month: string) => {
        const slot = screen.getByTestId(`calendar-page-slot-${month}`, { includeHiddenElements: true });
        return monthPageSlot(month) * 320 + StyleSheet.flatten(slot.props.style).transform[0].translateX + pagerAnimation.style().transform[0].translateX;
    };
    expect(within(destination).getByLabelText("2026-11-01, 1 events", { includeHiddenElements: true }).props.accessibilityState.selected).toBe(true);
    pagerAnimation.deferJS = true;
    if (input === "swipe") drag(-160);
    else fireEvent.press(screen.getByLabelText("Next month"));
    act(() => pagerAnimation.finish());
    expect(pagerAnimation.jsQueue).toHaveLength(1);
    expect(position("2026-11")).toBe(0);
    expect(screen.UNSAFE_getByType(MonthCalendar).props).toMatchObject({ month: "2026-10", selected: "2026-10-05" });
    pagerAnimation.deferUI = true;
    act(() => pagerAnimation.flushJS());
    expect(screen.UNSAFE_getByType(MonthCalendar).props).toMatchObject({ month: "2026-11", selected: "2026-11-01" });
    expect(screen.getByText("Sunday, 1 November")).toBeTruthy();
    expect(screen.getByLabelText("Open November first")).toBeTruthy();
    expect(screen.queryByLabelText("Open Plan")).toBeNull();
    expect(screen.getByTestId("calendar-month-page-2026-11")).toBe(destination);
    expect(position("2026-11")).toBe(0); // React committed, reset has not run.
    expect(pagerAnimation.style().transform[0].translateX).toBe(-640);
    expect(screen.getByTestId("calendar-month-page-2026-12", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("calendar-month-page-2026-09", { includeHiddenElements: true })).toBeNull();
    act(() => pagerAnimation.flushUI());
    expect(position("2026-11")).toBe(0);
    expect(pagerAnimation.style().transform[0].translateX).toBe(-320);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4)); // Newly needed December only.
    const december = monthWindow("2026-12");
    expect(fetchMock).toHaveBeenLastCalledWith("space", december.from, december.to);
    const calls = fetchMock.mock.calls.length;
    pagerAnimation.deferUI = false;
    if (input === "swipe") drag(160);
    else fireEvent.press(screen.getByLabelText("Previous month"));
    act(() => pagerAnimation.finish());
    expect(position("2026-10")).toBe(0);
    const returning = screen.getByTestId("calendar-month-page-2026-10", { includeHiddenElements: true });
    expect(within(returning).getByLabelText("2026-10-01, 1 events", { includeHiddenElements: true }).props.accessibilityState.selected).toBe(true);
    pagerAnimation.deferUI = true;
    act(() => pagerAnimation.flushJS());
    expect(screen.UNSAFE_getByType(MonthCalendar).props).toMatchObject({ month: "2026-10", selected: "2026-10-01" });
    expect(screen.getByText("Thursday, 1 October")).toBeTruthy();
    expect(screen.getByLabelText("Open October first")).toBeTruthy();
    expect(position("2026-10")).toBe(0);
    expect(screen.getByTestId("calendar-month-page-2026-10")).toBe(returning);
    act(() => pagerAnimation.flushUI());
    expect(position("2026-10")).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    expect(rendered.some((state) => state.month === "2026-11")).toBe(true);
    expect(rendered.every((state) => state.selected.startsWith(state.month))).toBe(true);
    expect(rendered.filter((state) => state.month === "2026-11").every((state) => state.selected === "2026-11-01")).toBe(true);
    pagerAnimation.deferUI = false;
    drag(-30); act(() => pagerAnimation.finish());
    expect(screen.UNSAFE_getByType(MonthCalendar).props).toMatchObject({ month: "2026-10", selected: "2026-10-01" });
    expect(screen.getByLabelText("Open October first")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(calls);
    pagerAnimation.deferJS = false;
    for (const x of [-160, 160, -160, 160]) {
        drag(x); drag(-x);
        act(() => pagerAnimation.finish());
        expect(screen.getByLabelText(x < 0 ? "Open November first" : "Open October first")).toBeTruthy();
        expect(fetchMock).toHaveBeenCalledTimes(calls);
    }
    screen.unmount(); realStore.getState().clear(); jest.useRealTimers();
});
it.each([
    [-90, 0, 0, 320, 1], [90, 0, 0, 320, -1], [-20, 0, -640, 320, 1], [20, 0, 640, 320, -1],
    [19, 0, 9999, 320, 0], [89, 0, 639, 320, 0], [100, 100, 9999, 320, 0], [10, 0, 100, 0, 0],
    [-180, 0, 0, 640, 1], [-90, 0, 0, 640, 0], [40, 0, 1280, 640, -1],
])("width-relative decision x=%s y=%s v=%s width=%s returns %s", (x, y, velocity, width, expected) => {
    expect(monthSwipeDirection(x, y, velocity, width)).toBe(expected);
});
