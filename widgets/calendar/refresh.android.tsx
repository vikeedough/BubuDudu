import { getWidgetInfo, requestWidgetUpdateById } from "react-native-android-widget";

import { queueWidgetDraw, renderCalendarWidget } from "./android-task";

export async function refreshPlatformWidgets() {
    for (const { widgetName, widgetId } of await getWidgetInfo("BubuDuduCalendar")) {
        await queueWidgetDraw(() => requestWidgetUpdateById({ widgetName, widgetId, renderWidget: renderCalendarWidget }));
    }
}
