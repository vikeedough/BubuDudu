import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { cancelAnimation, Easing, runOnJS, runOnUI, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import CustomText from "@/components/CustomText";
import { Colors } from "@/constants/colors";
import { addDays, dateInSingapore } from "@/utils/calendar";
import { calendarDisplayItems } from "@/utils/calendar-display";
import { layoutCalendarWeeks, monthLayoutItems } from "@/utils/calendar-month-layout";
import { getReadableTextColor } from "@/utils/colors";

import type { CalendarOccurrence } from "@/types/calendar";
import type { ReactNode } from "react";
import type { SharedValue } from "react-native-reanimated";

export const MONTH_EVENT_LANES = 3;
export const MONTH_WEEK_HEIGHT = 104;

export function monthWindow(month: string) {
    const first = month + "-01";
    const from = addDays(first, -new Date(first + "T00:00:00Z").getUTCDay());
    return { from, to: addDays(from, 41) };
}
export function offsetMonth(month: string, offset: number) {
    const date = new Date(month + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
}
export function monthPageSlot(month: string) {
    return (Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1) % 3;
}
export function monthSwipeDirection(x: number, y: number, velocityX: number, width: number) {
    "worklet";
    if (width <= 0 || Math.abs(x) <= Math.abs(y) * 1.5) return 0;
    const farEnough = Math.abs(x) >= width * 0.28;
    const flick = Math.abs(x) >= width * 0.06 && Math.abs(velocityX) >= width * 2 && Math.sign(velocityX) === Math.sign(x);
    if (!farEnough && !flick) return 0;
    return x < 0 ? 1 : -1;
}
export default function MonthCalendar({ month, selected, occurrences, adjacentOccurrences = {}, todayRequest = 0, onSelect, onMonth }: {
    month: string; selected: string; occurrences: CalendarOccurrence[];
    todayRequest?: number;
    adjacentOccurrences?: Record<string, CalendarOccurrence[] | undefined>;
    onSelect: (date: string) => void; onMonth: (offset: number) => void;
}) {
    const [width, setWidth] = useState(0);
    const drag = useSharedValue(0);
    // 0 idle, 1 dragging, 2 settling, 3 awaiting canonical React commit/reset.
    const phase = useSharedValue(0);
    const ticket = useSharedValue(0);
    // A pan can outlive the React render that registered it. Read the source
    // layout on the UI thread, and only accept its commit once on JS.
    const layout = useRef(0);
    const readyLayout = useSharedValue(0);
    const panTicket = useSharedValue(-1);
    const currentSlot = monthPageSlot(month);
    const centeredSlot = useSharedValue(currentSlot);
    const latest = useRef(onMonth);
    useLayoutEffect(() => { latest.current = onMonth; }, [onMonth]);
    const committedTicket = useRef(-1);
    const mounted = useRef(true);
    const commit = useCallback((direction: number, sourceLayout: number, transitionTicket: number) => {
        if (!mounted.current || layout.current !== sourceLayout || committedTicket.current >= transitionTicket) return;
        committedTicket.current = transitionTicket;
        latest.current(direction);
    }, []);
    useLayoutEffect(() => {
        const revision = ++layout.current;
        runOnUI(() => {
            "worklet";
            if (revision <= readyLayout.value) return;
            readyLayout.value = revision;
            ticket.value++;
            cancelAnimation(drag);
            drag.value = 0;
            centeredSlot.value = currentSlot;
            phase.value = 0;
        })();
    }, [month, width, todayRequest, currentSlot, centeredSlot, drag, phase, ticket, readyLayout]);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; cancelAnimation(drag); };
    }, [drag]);
    const settle = useCallback((direction: number) => {
        "worklet";
        const sourceLayout = readyLayout.value;
        phase.value = 2;
        const transitionTicket = ++ticket.value;
        drag.value = withTiming(-direction * width, { duration: 220, easing: Easing.out(Easing.cubic) }, (finished) => {
            if (ticket.value !== transitionTicket || phase.value !== 2) return;
            if (!finished) {
                phase.value = 0;
                drag.value = 0;
                return;
            }
            if (direction) {
                phase.value = 3;
                runOnJS(commit)(direction, sourceLayout, transitionTicket);
            } else phase.value = 0;
        });
    }, [commit, drag, phase, readyLayout, ticket, width]);
    const navigate = (direction: number) => {
        // Before the first layout there is no measured page to animate.
        if (!width) { onMonth(direction); return; }
        const revision = layout.current;
        runOnUI(() => {
            "worklet";
            if (phase.value === 0 && readyLayout.value === revision) settle(direction);
        })();
    };
    const selectDate = (date: string) => {
        runOnUI(() => {
            "worklet";
            if (phase.value === 0) runOnJS(onSelect)(date);
        })();
    };
    const intent = Math.max(12, Math.min(24, width * 0.05));
    const swipe = useMemo(() => Gesture.Pan().enabled(width > 0).maxPointers(1).activeOffsetX([-intent, intent]).failOffsetY([-intent, intent])
        // Touch-down doesn't lock the pager. A rejected touch stays rejected
        // even if the previous settle or recenter finishes before activation.
        .onBegin(() => {
            // A single pan recognizer cannot begin twice in one drag. If its
            // terminal events were lost, restore that drag before accepting more.
            if (phase.value === 1) settle(0);
            panTicket.value = phase.value === 0 ? ticket.value : -1;
        })
        .onStart(() => { if (phase.value === 0 && panTicket.value === ticket.value) phase.value = 1; })
        .onUpdate((event) => {
            if (phase.value === 1 && panTicket.value === ticket.value) drag.value = Math.max(-width, Math.min(width, event.translationX));
        })
        .onEnd((event, success) => {
            if (phase.value === 1 && panTicket.value === ticket.value) settle(success ? monthSwipeDirection(event.translationX, event.translationY, event.velocityX, width) : 0);
        })
        .onFinalize(() => { if (phase.value === 1 && panTicket.value === ticket.value) settle(0); }),
    [drag, intent, panTicket, phase, settle, ticket, width]);
    const trackStyle = useAnimatedStyle(() => ({
        // Slots stay in place across React commit. Only the reset worklet moves
        // their positions and this offset together, leaving the same pixels.
        transform: [{ translateX: -width + drag.value }],
    }));
    const months = [offsetMonth(month, -1), month, offsetMonth(month, 1)];
    return <GestureDetector gesture={swipe}><View testID="calendar-month-viewport" style={styles.viewport}
        onLayout={(event) => { const next = event.nativeEvent.layout.width; if (next > 0) setWidth(next); }}>
        {width ? <Animated.View testID="calendar-month-track" style={[styles.track, { width: width * 3 }, trackStyle]}>
            {months.sort((a, b) => monthPageSlot(a) - monthPageSlot(b)).map((pageMonth) => <MonthSlot key={pageMonth} month={pageMonth}
                slot={monthPageSlot(pageMonth)} width={width} centeredSlot={centeredSlot} current={pageMonth === month}>
                <MonthPage month={pageMonth} selected={pageMonth === month ? selected : pageMonth + "-01"} occurrences={pageMonth === month ? occurrences : adjacentOccurrences[pageMonth] ?? occurrences}
                    loading={pageMonth !== month && !adjacentOccurrences[pageMonth]} onSelect={selectDate} onMonth={navigate} />
            </MonthSlot>)}
        </Animated.View> : <MonthPage month={month} selected={selected} occurrences={occurrences} onSelect={selectDate} onMonth={navigate} />}
    </View></GestureDetector>;
}
function MonthSlot({ month, slot, width, centeredSlot, current, children }: {
    month: string; slot: number; width: number; centeredSlot: SharedValue<number>; current: boolean; children: ReactNode;
}) {
    const position = useAnimatedStyle(() => {
        const index = (slot - centeredSlot.value + 4) % 3;
        return { transform: [{ translateX: (index - slot) * width }] };
    });
    return <Animated.View testID={`calendar-page-slot-${month}`} style={[{ width }, position]} pointerEvents={current ? "auto" : "none"}
        accessibilityElementsHidden={!current} importantForAccessibility={current ? "auto" : "no-hide-descendants"}>{children}</Animated.View>;
}
function MonthPage({ month, selected, occurrences, loading, onSelect, onMonth }: {
    month: string; selected: string; occurrences: CalendarOccurrence[]; loading?: boolean;
    onSelect: (date: string) => void; onMonth: (offset: number) => void;
}) {
    const { from, to } = monthWindow(month);
    const weeks = useMemo(() => layoutCalendarWeeks(from, monthLayoutItems(calendarDisplayItems(occurrences, from, to)), MONTH_EVENT_LANES), [occurrences, from, to]);
    const title = new Date(month + "-01T00:00:00Z").toLocaleDateString("en-SG", { month: "long", year: "numeric", timeZone: "UTC" });
    return <View testID={`calendar-month-page-${month}`} style={styles.container}>
        <View style={styles.heading}>
            <TouchableOpacity accessibilityLabel="Previous month" onPress={() => onMonth(-1)} style={styles.arrow}><CustomText weight="bold">‹</CustomText></TouchableOpacity>
            <CustomText weight="bold" style={styles.title}>{title}</CustomText>
            {loading && <ActivityIndicator style={styles.previewLoading} size="small" color={Colors.darkGreenText} accessibilityLabel="Loading event indicators" />}
            <TouchableOpacity accessibilityLabel="Next month" onPress={() => onMonth(1)} style={styles.arrow}><CustomText weight="bold">›</CustomText></TouchableOpacity>
        </View>
        <View style={styles.grid}>{["S", "M", "T", "W", "T", "F", "S"].map((day, i) => <View key={i} style={styles.weekday}><CustomText style={styles.muted}>{day}</CustomText></View>)}</View>
        {weeks.map((week) => <View key={week.dates[0]} testID={`calendar-week-${month}-${week.dates[0]}`} style={styles.week}>
            <View style={styles.grid}>{week.dates.map((date, column) => {
                const active = date === selected;
                return <TouchableOpacity key={date} accessibilityRole="button" accessibilityLabel={`${date}, ${week.eventCounts[column]} events`} accessibilityState={{ selected: active }}
                    onPress={() => onSelect(date)} style={[styles.day, active && styles.selected, date === dateInSingapore() && styles.today]}>
                    <CustomText weight={active ? "bold" : "medium"} style={[styles.dayText, !date.startsWith(month) && styles.muted]}>{Number(date.slice(8))}</CustomText>
                </TouchableOpacity>;
            })}</View>
            {week.segments.map((segment) => <View key={segment.occurrenceKey} testID={`month-event-${month}-${week.dates[0]}-${segment.occurrenceKey}`}
                style={[styles.segmentPosition, { left: `${segment.startColumn / 7 * 100}%`, width: `${segment.columnSpan / 7 * 100}%`, top: 26 + segment.lane * 20 }]}>
                <View style={[styles.segment, { backgroundColor: Colors[segment.colorKey],
                    borderTopLeftRadius: segment.continuesBefore ? 0 : 3, borderBottomLeftRadius: segment.continuesBefore ? 0 : 3,
                    borderTopRightRadius: segment.continuesAfter ? 0 : 3, borderBottomRightRadius: segment.continuesAfter ? 0 : 3 }]}>
                    <CustomText weight="semibold" numberOfLines={1} ellipsizeMode="tail" pointerEvents="none" accessible={false}
                        style={[styles.segmentText, (segment.columnSpan > 1 || segment.continuesBefore || segment.continuesAfter) && { textAlign: "center" },
                            { color: getReadableTextColor(Colors[segment.colorKey], Colors.white, Colors.black) }]}>{segment.title}</CustomText>
                    <View style={styles.segmentHitAreas}>{Array.from({ length: segment.columnSpan }, (_, offset) => {
                        const date = week.dates[segment.startColumn + offset];
                        return <TouchableOpacity key={date} accessibilityRole="button" accessibilityLabel={`Select ${date}: ${segment.title}`} accessibilityState={{ selected: date === selected }}
                            onPress={() => onSelect(date)} style={styles.segmentHitArea} />;
                    })}</View>
                </View>
            </View>)}
            {week.overflow.map((count, column) => count > 0 && <TouchableOpacity key={column} accessibilityRole="button" accessibilityLabel={`${week.dates[column]}, ${count} more events`}
                onPress={() => onSelect(week.dates[column])} style={[styles.overflow, { left: `${column / 7 * 100}%` }]}>
                <CustomText numberOfLines={1} style={styles.more}>+{count} more</CustomText>
            </TouchableOpacity>)}
        </View>)}
    </View>;
}
const styles = StyleSheet.create({
    viewport: { overflow: "hidden", borderRadius: 15, backgroundColor: Colors.white },
    track: { flexDirection: "row" },
    container: { backgroundColor: Colors.white, borderRadius: 15, paddingHorizontal: 3, paddingBottom: 4 },
    heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 6 },
    previewLoading: { position: "absolute", right: 44 },
    arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    title: { fontSize: 17, color: Colors.darkGreenText },
    grid: { flexDirection: "row", flexWrap: "wrap" },
    weekday: { width: "14.2857%", alignItems: "center", paddingVertical: 6 },
    week: { height: MONTH_WEEK_HEIGHT },
    day: { width: "14.2857%", height: MONTH_WEEK_HEIGHT, alignItems: "center", paddingTop: 4, borderRadius: 8, borderWidth: 1, borderColor: "transparent" },
    dayText: { color: Colors.darkGreenText, fontSize: 14 },
    selected: { backgroundColor: Colors.yellow },
    today: { borderColor: Colors.green },
    muted: { color: Colors.gray, fontSize: 12 },
    segmentPosition: { position: "absolute", height: 18, paddingHorizontal: 1 },
    segment: { height: 18, borderRadius: 3, justifyContent: "center", overflow: "hidden" },
    segmentText: { fontSize: 10, paddingHorizontal: 3, lineHeight: 14 },
    segmentHitAreas: { ...StyleSheet.absoluteFillObject, flexDirection: "row" },
    segmentHitArea: { flex: 1, height: 18 },
    overflow: { position: "absolute", top: 86, height: 16, width: "14.2857%", paddingHorizontal: 2 },
    more: { fontSize: 9, color: Colors.darkGreenText },
});
