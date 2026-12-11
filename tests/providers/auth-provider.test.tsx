import { act, render, waitFor } from "@testing-library/react-native";

import { supabase } from "@/api/clients/supabaseClient";
import AuthProvider from "@/providers/auth-provider";
import { useCalendarStore } from "@/stores/CalendarStore";
import { useGalleryStore } from "@/stores/GalleryStore";
import { clearWidgetPrivateData } from "@/widgets/calendar/sync";

import type { Session } from "@supabase/supabase-js";

jest.mock("@/stores/CalendarStore", () => ({ useCalendarStore: { getState: () => ({ clear: mockClearCalendar }) } }));
jest.mock("@/stores/GalleryStore", () => ({ useGalleryStore: { getState: () => ({ clear: mockClearGallery }) } }));
jest.mock("@/widgets/calendar/sync", () => ({ clearWidgetPrivateData: jest.fn().mockResolvedValue(undefined), reportWidgetError: jest.fn() }));

const mockClearCalendar = jest.fn();
const mockClearGallery = jest.fn();
const session = (id: string) => ({ user: { id } }) as Session;
let authChanged: (event: string, next: Session | null) => void;
let unsubscribe: jest.Mock;

beforeEach(() => {
    mockClearCalendar.mockClear();
    mockClearGallery.mockClear();
    (clearWidgetPrivateData as jest.Mock).mockClear();
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: session("first") }, error: null });
    unsubscribe = jest.fn();
    (supabase.auth.onAuthStateChange as jest.Mock).mockImplementation((callback) => {
        authChanged = callback;
        return { data: { subscription: { unsubscribe } } };
    });
});

it("preserves Gallery and Calendar cleanup on account replacement and widget cleanup on logout", async () => {
    const view = render(<AuthProvider />);
    await waitFor(() => expect(useGalleryStore.getState().clear).toHaveBeenCalledTimes(1));
    expect(useCalendarStore.getState().clear).toHaveBeenCalledTimes(1);
    expect(clearWidgetPrivateData).not.toHaveBeenCalled();

    await act(async () => authChanged("SIGNED_IN", session("second")));
    expect(mockClearGallery).toHaveBeenCalledTimes(2);
    expect(mockClearCalendar).toHaveBeenCalledTimes(2);
    expect(clearWidgetPrivateData).toHaveBeenCalledTimes(1);

    await act(async () => authChanged("SIGNED_OUT", null));
    expect(mockClearGallery).toHaveBeenCalledTimes(3);
    expect(mockClearCalendar).toHaveBeenCalledTimes(3);
    expect(clearWidgetPrivateData).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it("retains both feature caches and widget snapshots on same-account session events", async () => {
    const view = render(<AuthProvider />);
    await waitFor(() => expect(mockClearGallery).toHaveBeenCalledTimes(1));
    await act(async () => {
        authChanged("INITIAL_SESSION", session("first"));
        authChanged("TOKEN_REFRESHED", session("first"));
    });
    expect(mockClearGallery).toHaveBeenCalledTimes(1);
    expect(mockClearCalendar).toHaveBeenCalledTimes(1);
    expect(clearWidgetPrivateData).not.toHaveBeenCalled();
    view.unmount();
});
