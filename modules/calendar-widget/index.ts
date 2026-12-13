import { requireOptionalNativeModule } from "expo-modules-core";

export interface CalendarWidgetNativeModule {
    getCalendarURL(): string | null;
    setPayload(payload: string): void;
    getPayload(): string | null;
    scheduleMidnight(): void;
    clearNavigation?(): void;
    getMonth?(widgetId: number): string | null;
    setMonth?(widgetId: number, month: string | null): void;
}
export default requireOptionalNativeModule<CalendarWidgetNativeModule>("BubuDuduCalendarWidget");
