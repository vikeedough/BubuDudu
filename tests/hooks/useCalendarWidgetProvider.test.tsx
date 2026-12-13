import { act, render, waitFor } from "@testing-library/react-native";
import { AppState } from "react-native";

import { fetchCalendar } from "@/api/endpoints/calendar";
import CalendarWidgetProvider from "@/providers/calendar-widget-provider";
import { useCalendarStore } from "@/stores/CalendarStore";
import { getSpaceId, subscribeToSpaceId } from "@/utils/secure-store";
import { publishCalendarWidget, setWidgetOwner } from "@/widgets/calendar/sync";

import { calendarTestEvent } from "../helpers/calendar";

const mockAuth = { session: { user: { id: "member" } } as { user: { id: string } } | null, isLoading: false };
jest.mock("@/modules/calendar-widget", () => ({ __esModule: true, default: {} }));
jest.mock("@/hooks/useAuthContext", () => ({ useAuthContext: () => mockAuth }));
jest.mock("@/hooks/useCalendarRealtime", () => ({ useCalendarRealtime: jest.fn() }));
jest.mock("@/api/endpoints/calendar", () => ({ fetchCalendar: jest.fn() }));
jest.mock("@/widgets/calendar/sync", () => ({ setWidgetOwner: jest.fn().mockResolvedValue(1), publishCalendarWidget: jest.fn().mockResolvedValue(undefined), reportWidgetError: jest.fn() }));

beforeEach(() => {
    jest.spyOn(AppState, "addEventListener").mockImplementation(() => ({ remove: jest.fn() }));
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T00:00:00+08:00"));
    useCalendarStore.getState().clear();
    (getSpaceId as jest.Mock).mockResolvedValue("space");
    (fetchCalendar as jest.Mock).mockReset().mockResolvedValue({ events: [calendarTestEvent()], exceptions: [] });
    (publishCalendarWidget as jest.Mock).mockClear(); (setWidgetOwner as jest.Mock).mockClear();
    mockAuth.session = { user: { id: "member" } };
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it("loads and publishes a bounded cache without visiting Calendar; invalidation refreshes it", async () => {
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(publishCalendarWidget).toHaveBeenCalled());
    expect(setWidgetOwner).toHaveBeenCalledWith("member:space");
    expect(fetchCalendar).toHaveBeenCalledWith("space", "2026-07-26", "2026-09-05");
    expect(useCalendarStore.getState().spaceId).toBeNull();
    (fetchCalendar as jest.Mock).mockResolvedValue({ events: [calendarTestEvent({ title: "Changed plan" })], exceptions: [] });
    await act(async () => { await useCalendarStore.getState().refresh(); jest.advanceTimersByTime(150); });
    await waitFor(() => expect(publishCalendarWidget).toHaveBeenLastCalledWith([expect.objectContaining({ title: "Changed plan" })], 1, "2026-08-09"));
    view.unmount();
});
it("does not publish an in-flight cache response after the session signs out", async () => {
    let resolve!: (value: unknown) => void;
    (fetchCalendar as jest.Mock).mockImplementation(() => new Promise((done) => { resolve = done; }));
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(fetchCalendar).toHaveBeenCalled());
    mockAuth.session = null;
    view.rerender(<CalendarWidgetProvider />);
    await waitFor(() => expect(setWidgetOwner).toHaveBeenCalledWith(null));
    await act(async () => { resolve({ events: [calendarTestEvent()], exceptions: [] }); });
    expect(publishCalendarWidget).not.toHaveBeenCalled();
    view.unmount();
});
it("rebuilds the bounded window on Singapore month rollover/foreground", async () => {
    let foreground!: (state: "active") => void;
    const listener = jest.spyOn(AppState, "addEventListener").mockImplementation((_event, callback) => { foreground = callback; return { remove: jest.fn() }; });
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(publishCalendarWidget).toHaveBeenCalled());
    jest.setSystemTime(new Date("2026-08-31T16:00:00Z"));
    await act(async () => foreground("active"));
    await waitFor(() => expect(fetchCalendar).toHaveBeenCalledWith("space", "2026-08-30", "2026-10-10"));
    view.unmount(); listener.mockRestore();
});

it("shares current cache, caps outer concurrency and leaves pager cache free of historical batches", async () => {
    await useCalendarStore.getState().prefetch("space", "2026-07-26", "2026-09-05");
    let requests = 0, peak = 0;
    (fetchCalendar as jest.Mock).mockClear().mockImplementation(async () => {
        peak = Math.max(peak, ++requests);
        await Promise.resolve();
        requests--;
        return { events: [], exceptions: [] };
    });
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(publishCalendarWidget).toHaveBeenCalledTimes(2));
    expect(fetchCalendar).toHaveBeenCalledTimes(8);
    expect(peak).toBe(2);
    expect(Object.keys(useCalendarStore.getState().cache)).toHaveLength(1);
    await act(async () => { await useCalendarStore.getState().prefetch("space", "2026-08-30", "2026-10-10"); jest.advanceTimersByTime(200); });
    expect(fetchCalendar).toHaveBeenCalledTimes(9);
    expect(publishCalendarWidget).toHaveBeenCalledTimes(2);
    view.unmount();
});
it("does not mark failed outer batches as synchronized", async () => {
    (fetchCalendar as jest.Mock).mockResolvedValueOnce({ events: [], exceptions: [] }).mockRejectedValueOnce(new Error("offline"));
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(fetchCalendar).toHaveBeenCalledTimes(3));
    expect(publishCalendarWidget).toHaveBeenCalledTimes(1);
    expect(publishCalendarWidget).toHaveBeenCalledWith([], 1, "2026-08-09", true);
    view.unmount();
});
it("switches spaces while a batch is pending and drops its eventual result", async () => {
    let changed!: () => void, resolve!: (value: unknown) => void;
    (subscribeToSpaceId as jest.Mock).mockImplementationOnce((notify) => { changed = notify; return jest.fn(); });
    (fetchCalendar as jest.Mock).mockResolvedValueOnce({ events: [], exceptions: [] })
        .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    (setWidgetOwner as jest.Mock).mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const view = render(<CalendarWidgetProvider />);
    await waitFor(() => expect(fetchCalendar).toHaveBeenCalledTimes(3));
    (getSpaceId as jest.Mock).mockResolvedValue("other");
    await act(async () => changed());
    await waitFor(() => expect(setWidgetOwner).toHaveBeenCalledWith("member:other"));
    await act(async () => resolve({ events: [calendarTestEvent()], exceptions: [] }));
    expect((publishCalendarWidget as jest.Mock).mock.calls.map((call) => call[1])).toEqual([1, 2, 2]);
    view.unmount();
});
