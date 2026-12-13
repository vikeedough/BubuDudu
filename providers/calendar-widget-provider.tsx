import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { fetchCalendar } from "@/api/endpoints/calendar";
import { useAuthContext } from "@/hooks/useAuthContext";
import { useCalendarRealtime } from "@/hooks/useCalendarRealtime";
import WidgetNative from "@/modules/calendar-widget";
import { calendarWindowKey, useCalendarStore } from "@/stores/CalendarStore";
import { addDays, dateInSingapore, expandOccurrences } from "@/utils/calendar";
import { getIsOnline } from "@/utils/offline/network";
import { getSpaceId, subscribeToSpaceId } from "@/utils/secure-store";
import { widgetRanges } from "@/widgets/calendar/navigation";
import { publishCalendarWidget, reportWidgetError, setWidgetOwner } from "@/widgets/calendar/sync";

// Mounted under AuthProvider regardless of the selected tab. The existing
// realtime hook now has one session-wide subscriber instead of a tab subscriber.
export default function CalendarWidgetProvider() {
    const { session, isLoading } = useAuthContext();
    const userId = session?.user.id;
    const [spaceId, setSpace] = useState<string | null>(null);
    useCalendarRealtime(userId ? spaceId : null);
    useEffect(() => {
        if (isLoading) return;
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let debounce: ReturnType<typeof setTimeout> | undefined;
        let identity: string | null | undefined;
        let ticket = 0;
        let epoch = 0;
        let published = "";
        let pending = Promise.resolve();
        const sync = async (revision: number) => {
            const valid = () => active && revision === epoch;
            const space = userId ? await getSpaceId() : null;
            if (!valid()) return;
            const next = userId && space ? `${userId}:${space}` : null;
            if (identity !== next) {
                identity = next;
                published = "";
                setSpace(space);
                const newTicket = await setWidgetOwner(next);
                if (!valid()) return;
                ticket = newTicket;
            }
            if (!next || !space || !WidgetNative) return;
            const today = dateInSingapore();
            const version = useCalendarStore.getState().cacheVersion;
            const key = `${version}:${today.slice(0, 7)}`;
            if (published === key) return;
            const fresh = () => valid() && version === useCalendarStore.getState().cacheVersion;
            const [current, ...outer] = widgetRanges(today);
            await useCalendarStore.getState().prefetch(space, current.from, current.to);
            if (!fresh()) return;
            const window = useCalendarStore.getState().cache[calendarWindowKey(space, current.from, current.to)];
            if (window?.version !== version) return;
            await publishCalendarWidget(window.occurrences, ticket, today, true);

            // Only the shared current page goes into CalendarStore. Keep the
            // outer batches transient to avoid eight store updates on the UI.
            const occurrences = new Map(window.occurrences.map((item) => [item.key, item]));
            for (let i = 0; i < outer.length; i += 2) {
                if (!fresh() || !getIsOnline()) return;
                const pair = await Promise.allSettled(outer.slice(i, i + 2).map(async ({ from, to }) => {
                    const { events, exceptions } = await fetchCalendar(space, from, to);
                    return fresh() ? expandOccurrences(events, exceptions, from, to) : [];
                }));
                if (!fresh()) return;
                for (const result of pair) {
                    if (result.status === "rejected") throw result.reason;
                    for (const item of result.value) occurrences.set(item.key, item);
                }
            }
            if (!fresh()) return;
            await publishCalendarWidget([...occurrences.values()], ticket, today);
            if (fresh()) published = key;
        };
        const run = () => {
            const revision = epoch;
            pending = pending.then(() => sync(revision)).catch(reportWidgetError);
        };
        const clock = () => {
            clearTimeout(timer);
            run();
            timer = setTimeout(clock, Date.parse(addDays(dateInSingapore(), 1) + "T00:00:00+08:00") - Date.now() + 50);
        };
        const store = useCalendarStore.subscribe((state, previous) => {
            if (state.cacheVersion !== previous.cacheVersion) {
                clearTimeout(debounce);
                debounce = setTimeout(run, 100);
            }
        });
        const space = subscribeToSpaceId(() => {
            // A slow previous space must neither publish nor delay cleanup.
            epoch++;
            identity = undefined;
            pending = Promise.resolve();
            run();
        });
        const foreground = AppState.addEventListener("change", (state) => { if (state === "active") clock(); });
        clock();
        return () => { active = false; clearTimeout(timer); clearTimeout(debounce); store(); space(); foreground.remove(); };
    }, [userId, isLoading]);
    return null;
}
