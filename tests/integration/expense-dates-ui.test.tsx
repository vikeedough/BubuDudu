import { act, fireEvent, render } from "@testing-library/react-native";
import React from "react";
import { Platform, ScrollView } from "react-native";

import PickerWheel from "@/components/common/PickerWheel";
import ExpenseDatePicker from "@/components/expenses/ExpenseDatePicker";
import ExpenseModal from "@/components/expenses/ExpenseModal";

import type { Expense, ExpenseCategory } from "@/api/endpoints/types";

const mockScrollTo = jest.fn();
const mockWheelMount = jest.fn();

jest.mock("react-native-gesture-handler", () => {
    const React = jest.requireActual("react");
    const { ScrollView } = jest.requireActual("react-native");
    return {
        ScrollView: React.forwardRef(function MockScrollView(props: { contentOffset?: { x: number; y: number } }, ref: React.Ref<unknown>) {
            const initialOffset = React.useRef(props.contentOffset);
            React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
            React.useEffect(() => {
                if (initialOffset.current) mockWheelMount(initialOffset.current);
            }, []);
            return React.createElement(ScrollView, props);
        }),
        GestureDetector: ({ children }: { children: React.ReactNode }) => children,
        Gesture: { Native: () => ({ simultaneousWithExternalGesture: jest.fn() }) },
    };
});

const category: ExpenseCategory = {
    id: "food", space_id: "space", created_by: "member", name: "Food",
    color: "#F04770", sort_order: 0, is_default: true, created_at: "",
};
const modalProps = {
    isOpen: false, mode: "create" as const, expenses: [], categories: [category],
    currentUserId: "member", currentUserProfile: null, partnerProfile: null,
    isLoadingCategories: false, isSaving: false, onClose: jest.fn(), onSave: jest.fn(),
};
const wheelProps = {
    data: [1, 2, 3, 4], value: 2, onPick: jest.fn(), width: 90,
    textColor: "#000000", dimTextColor: "#888888",
};
const scrollEvent = (y: number, velocity = 0) => ({
    nativeEvent: { contentOffset: { x: 0, y }, velocity: { y: velocity } },
});

beforeEach(() => {
    mockScrollTo.mockClear();
    mockWheelMount.mockClear();
});

it.each(["ios", "android"])("initializes wheels on every open using the displayed local day on %s", (platform) => {
    jest.replaceProperty(Platform, "OS", platform as typeof Platform.OS);
    const firstDay = new Date(2024, 0, 31, 23, 45);
    const nextDay = new Date(2024, 1, 29, 0, 15);
    const view = render(<ExpenseModal {...modalProps} initialPaidAt={firstDay} />);
    view.rerender(<ExpenseModal {...modalProps} isOpen initialPaidAt={firstDay} />);
    expect(view.UNSAFE_getByType(ExpenseDatePicker).props.value).toEqual(new Date(2024, 0, 31));
    view.rerender(<ExpenseModal {...modalProps} initialPaidAt={firstDay} />);
    mockWheelMount.mockClear();
    view.rerender(<ExpenseModal {...modalProps} isOpen initialPaidAt={nextDay} />);
    expect(view.UNSAFE_getByType(ExpenseDatePicker).props.value).toEqual(new Date(2024, 1, 29));
    // The first native render must already be on Feb 29, with no stale-day animation.
    expect(mockWheelMount.mock.calls.slice(0, 2)).toEqual([
        [{ x: 0, y: 30 }], [{ x: 0, y: 28 * 30 }],
    ]);
});

it("keeps the active draft when the displayed day or initialization props refresh", () => {
    const view = render(<ExpenseModal {...modalProps} isOpen initialPaidAt={new Date(2024, 0, 31)} />);
    const draftDay = new Date(2024, 1, 12);
    act(() => view.UNSAFE_getByType(ExpenseDatePicker).props.onChange(draftDay));
    fireEvent.changeText(view.getByPlaceholderText("What was it for?"), "Lunch");
    view.rerender(<ExpenseModal {...modalProps} isOpen initialPaidAt={new Date(2024, 2, 1)} currentUserId="refreshed-member" />);
    expect(view.UNSAFE_getByType(ExpenseDatePicker).props.value).toEqual(draftDay);
    expect(view.getByPlaceholderText("What was it for?").props.value).toBe("Lunch");
});

it("edits and saves the expense's own local date even when opened from another day", async () => {
    const savedDate = new Date(2024, 1, 29).toISOString();
    const expense: Expense = {
        id: "expense", space_id: "space", created_by: "member", paid_by: "member", category_id: "food",
        category_name: "Food", category_color: category.color, title: "Dinner", description: null,
        amount: 12.5, currency: "SGD", base_amount: 12.5, base_currency: "SGD", exchange_rate: 1,
        exchange_rate_date: null, conversion_status: "converted", paid_at: savedDate, created_at: savedDate,
    };
    const onSave = jest.fn().mockResolvedValue(undefined);
    const props = { ...modalProps, isOpen: true, mode: "edit" as const, expense, initialPaidAt: new Date(2025, 0, 1), onSave };
    const view = render(<ExpenseModal {...props} />);
    expect(view.UNSAFE_getByType(ExpenseDatePicker).props.value).toEqual(new Date(2024, 1, 29));
    await act(async () => fireEvent.press(view.getByText("Save")));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ paidAt: savedDate }));
    const draftDay = new Date(2024, 2, 3);
    act(() => view.UNSAFE_getByType(ExpenseDatePicker).props.onChange(draftDay));
    view.rerender(<ExpenseModal {...props} expense={{ ...expense }} />);
    expect(view.UNSAFE_getByType(ExpenseDatePicker).props.value).toEqual(draftDay);
    await act(async () => fireEvent.press(view.getByText("Save")));
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ paidAt: draftDay.toISOString() }));
});

it("clamps month/year changes to a valid local day without emitting unchanged dates or remounting", () => {
    const onChange = jest.fn();
    const view = render(<ExpenseDatePicker value={new Date(2024, 0, 31)} onChange={onChange} />);
    act(() => view.UNSAFE_getAllByType(PickerWheel)[1].props.onPick(31));
    expect(onChange).not.toHaveBeenCalled();
    act(() => view.UNSAFE_getAllByType(PickerWheel)[0].props.onPick("Feb"));
    expect(onChange).toHaveBeenLastCalledWith(new Date(2024, 1, 29));
    view.rerender(<ExpenseDatePicker value={onChange.mock.calls[0][0]} onChange={onChange} />);
    act(() => view.UNSAFE_getAllByType(PickerWheel)[2].props.onPick(2023));
    expect(onChange).toHaveBeenLastCalledWith(new Date(2023, 1, 28));
    view.rerender(<ExpenseDatePicker value={onChange.mock.calls[1][0]} onChange={onChange} />);
    expect(view.UNSAFE_getAllByType(PickerWheel)[1].props.value).toBe(28);
    expect(mockWheelMount).toHaveBeenCalledTimes(3);
});

it.each(["ios", "android"])("synchronizes external values on %s without treating programmatic momentum as a selection", (platform) => {
    jest.replaceProperty(Platform, "OS", platform as typeof Platform.OS);
    const onPick = jest.fn();
    const view = render(<PickerWheel {...wheelProps} onPick={onPick} />);
    const initialOffset = view.UNSAFE_getByType(ScrollView).props.contentOffset;
    expect(initialOffset).toEqual({ x: 0, y: 30 });
    expect(mockScrollTo).not.toHaveBeenCalled();
    view.rerender(<PickerWheel {...wheelProps} value={4} onPick={onPick} />);
    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenLastCalledWith({ y: 90, animated: platform !== "ios" });
    const scroll = view.UNSAFE_getByType(ScrollView);
    expect(scroll.props.contentOffset).toBe(initialOffset);
    fireEvent(scroll, "momentumScrollBegin");
    fireEvent(scroll, "momentumScrollEnd", scrollEvent(30));
    expect(onPick).not.toHaveBeenCalled();
});

it("commits an iOS fling once, with no redundant scroll or remount on controlled feedback", () => {
    jest.useFakeTimers();
    const onPick = jest.fn();
    const onInteractionEnd = jest.fn();
    const props = { ...wheelProps, onPick, onInteractionEnd };
    const view = render(<PickerWheel {...props} />);
    const scroll = view.UNSAFE_getByType(ScrollView);
    fireEvent(scroll, "scrollBeginDrag");
    fireEvent(scroll, "scrollEndDrag", scrollEvent(45, 1));
    fireEvent(scroll, "momentumScrollBegin");
    act(() => jest.advanceTimersByTime(100));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent(scroll, "scroll", scrollEvent(90));
    fireEvent(scroll, "momentumScrollEnd", scrollEvent(90));
    view.rerender(<PickerWheel {...props} value={4} />);
    fireEvent(scroll, "momentumScrollEnd", scrollEvent(90));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith(4);
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).not.toHaveBeenCalled();
    expect(mockWheelMount).toHaveBeenCalledTimes(1);
});

it("snaps a slow drag once and ignores a late duplicate momentum event", () => {
    const onPick = jest.fn();
    const view = render(<PickerWheel {...wheelProps} onPick={onPick} />);
    const scroll = view.UNSAFE_getByType(ScrollView);
    fireEvent(scroll, "scrollBeginDrag");
    fireEvent(scroll, "scrollEndDrag", scrollEvent(47));
    view.rerender(<PickerWheel {...wheelProps} value={3} onPick={onPick} />);
    fireEvent(scroll, "momentumScrollEnd", scrollEvent(47));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenLastCalledWith(3);
    expect(mockScrollTo).toHaveBeenCalledTimes(1);
    expect(mockScrollTo).toHaveBeenLastCalledWith({ y: 60, animated: false });
});

it("uses current selection and callback when a delayed drag settles after a rerender", () => {
    jest.useFakeTimers();
    const onPick = jest.fn();
    const nextOnPick = jest.fn();
    const view = render(<PickerWheel {...wheelProps} onPick={onPick} />);
    const scroll = view.UNSAFE_getByType(ScrollView);
    fireEvent(scroll, "scrollBeginDrag");
    fireEvent(scroll, "scrollEndDrag", scrollEvent(60, 1));
    view.rerender(<PickerWheel {...wheelProps} value={3} onPick={nextOnPick} />);
    act(() => jest.advanceTimersByTime(100));
    expect(onPick).not.toHaveBeenCalled();
    expect(nextOnPick).not.toHaveBeenCalled();
});
