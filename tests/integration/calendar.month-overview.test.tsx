import { fireEvent, render, within } from "@testing-library/react-native";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";

import MonthCalendar, { MONTH_WEEK_HEIGHT } from "@/components/calendar/MonthCalendar";
import { Colors } from "@/constants/colors";
import { expandOccurrences } from "@/utils/calendar";

import { calendarTestEvent } from "../helpers/calendar";

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock("react-native-reanimated", () => require("../mocks/calendarPager").reanimatedMock);
jest.mock("react-native-gesture-handler", () => ({
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    Gesture: { Pan: () => {
        const gesture: Record<string, jest.Mock> = {};
        for (const name of ["enabled", "maxPointers", "activeOffsetX", "failOffsetY", "onBegin", "onStart", "onUpdate", "onEnd", "onFinalize"]) gesture[name] = jest.fn(() => gesture);
        return gesture;
    } },
}));
const expand = (events: ReturnType<typeof calendarTestEvent>[]) => expandOccurrences(events, [], "2026-11-29", "2027-01-09");
it("renders one continuous Monday–Friday bar with separate day hit areas and single-line truncation", () => {
    const onSelect = jest.fn();
    const occurrences = expand([calendarTestEvent({ title: "Reservist with a long title", start_date: "2026-12-07", end_date: "2026-12-11" })]);
    const view = render(<MonthCalendar month="2026-12" selected="2026-12-07" occurrences={occurrences} onSelect={onSelect} onMonth={jest.fn()} />);
    const labels = view.getAllByText("Reservist with a long title");
    expect(labels).toHaveLength(1);
    expect(StyleSheet.flatten(labels[0].props.style).textAlign).toBe("center");
    expect(labels[0].props.numberOfLines).toBe(1);
    expect(labels[0].props.ellipsizeMode).toBe("tail");
    const segment = view.getByTestId(`month-event-2026-12-2026-12-06-${occurrences[0].key}`);
    expect(parseFloat(StyleSheet.flatten(segment.props.style).left)).toBeCloseTo(100 / 7);
    expect(parseFloat(StyleSheet.flatten(segment.props.style).width)).toBeCloseTo(500 / 7);
    fireEvent.press(view.getByLabelText("Select 2026-12-10: Reservist with a long title"));
    fireEvent.press(view.getByLabelText("Select 2026-12-11: Reservist with a long title"));
    expect(onSelect.mock.calls).toEqual([["2026-12-10"], ["2026-12-11"]]);
    expect(view.queryByText("Edit")).toBeNull();
});
it("limits busy days to three lanes, selects overflow and retains fixed sparse/busy row heights", () => {
    const events = Array.from({ length: 5 }, (_, i) => calendarTestEvent({ id: `event${i}`, title: `Plan ${i}`, start_date: "2026-12-07", end_date: "2026-12-07" }));
    const onSelect = jest.fn();
    const view = render(<MonthCalendar month="2026-12" selected="2026-12-07" occurrences={expand(events)} onSelect={onSelect} onMonth={jest.fn()} />);
    expect(within(view.getByTestId("calendar-week-2026-12-2026-12-06")).getAllByTestId(/^month-event-/)).toHaveLength(3);
    expect(StyleSheet.flatten(view.getByText("Plan 0").props.style).textAlign).not.toBe("center");
    expect(view.getByText("+2 more")).toBeTruthy();
    fireEvent.press(view.getByLabelText("2026-12-07, 2 more events"));
    expect(onSelect).toHaveBeenCalledWith("2026-12-07");
    const heights = () => view.getAllByTestId(/^calendar-week-/).map((row) => StyleSheet.flatten(row.props.style).height);
    expect(heights()).toEqual(Array(6).fill(MONTH_WEEK_HEIGHT));
    view.rerender(<MonthCalendar month="2026-12" selected="2026-12-07" occurrences={[]} onSelect={onSelect} onMonth={jest.fn()} />);
    expect(heights()).toEqual(Array(6).fill(MONTH_WEEK_HEIGHT));
});
it("renders observed holidays as existing-colour labels, retaining day selection", () => {
    const onSelect = jest.fn();
    const view = render(<MonthCalendar month="2026-08" selected="2026-08-10" occurrences={[]} onSelect={onSelect} onMonth={jest.fn()} />);
    expect(view.getByText("National Day (Observed)")).toBeTruthy();
    const segment = view.getByTestId("month-event-2026-08-2026-08-09-holiday:2026-08-10:National Day (Observed)");
    expect(segment.findAll((node: { props: { style?: StyleProp<ViewStyle> } }) => StyleSheet.flatten(node.props.style)?.backgroundColor === Colors.orange)).not.toHaveLength(0);
    fireEvent.press(view.getByLabelText("Select 2026-08-10: National Day (Observed)"));
    expect(onSelect).toHaveBeenCalledWith("2026-08-10");
});

it("centres both clipped portions of a recurring timed multi-day bar", () => {
    const occurrences = expand([calendarTestEvent({ title: "Desaru", is_all_day: false, start_date: null, end_date: null,
        starts_at: "2026-12-05T08:00:00Z", ends_at: "2026-12-07T08:00:00Z", recurrence_rule: "FREQ=WEEKLY", recurrence_end_date: "2026-12-12" })]);
    const view = render(<MonthCalendar month="2026-12" selected="2026-12-07" occurrences={occurrences} onSelect={jest.fn()} onMonth={jest.fn()} />);
    const labels = view.getAllByText("Desaru");
    expect(labels).toHaveLength(4);
    for (const label of labels) expect(StyleSheet.flatten(label.props.style).textAlign).toBe("center");
});
