import AppIntents
import WidgetKit
import SwiftUI

struct WidgetItem: Codable, Identifiable {
  let id: String
  let kind: String
  let title: String
  let date: String
  let isAllDay: Bool
  let startTime: String?
  let endTime: String?
  let colorKey: String
  let occurrenceKey: String?
  let startDate: String?
  let endDate: String?
  func timeLabel(_ day: String) -> String {
    if kind == "holiday" { return "Public holiday · All day" }
    if isAllDay { return "All day" }
    let from = date == day ? startTime ?? "" : "00:00"
    let to = occurrenceKey != nil || (endDate ?? date) == day ? endTime ?? "" : "24:00"
    return "\(from) – \(to)"
  }
}
struct WidgetDay: Codable, Identifiable {
  let date: String
  let day: Int
  let inMonth: Bool
  var id: String { date }
}
struct WidgetMonth: Codable {
  let key: String
  let available: Bool
  let previous: Bool
  let next: Bool
  let label: String
  let days: [WidgetDay]
  let weeks: [WidgetWeek]
}
struct WidgetSegment: Codable, Identifiable {
  let occurrenceKey: String
  let title: String
  let colorKey: String
  let startColumn: Int
  let columnSpan: Int
  let lane: Int
  let continuesBefore: Bool
  let continuesAfter: Bool
  var id: String { occurrenceKey }
}
struct WidgetWeek: Codable, Identifiable {
  let dates: [String]
  let segments: [WidgetSegment]
  let eventCounts: [Int]
  let overflow: [Int]
  var id: String { dates.first ?? "" }
  func hidden(_ column: Int, lanes: Int) -> Int {
    eventCounts[column] - segments.filter { $0.lane < lanes && $0.startColumn <= column && $0.startColumn + $0.columnSpan > column }.count
  }
}
private struct CalendarSpan {
  let key: String
  let title: String
  let color: String
  let allDay: Bool
  var start: String
  var end: String
  var time: String
}

// Mirrors layoutCalendarWeeks using only locally expanded occurrences.
enum CalendarMonthLayout {
  static func weeks(_ dates: [String], _ items: [WidgetItem]) -> [WidgetWeek] {
    var spans: [String: CalendarSpan] = [:]
    for item in items {
      let suffix = ":" + item.date
      let key = item.occurrenceKey ?? (item.endDate == nil && item.kind == "event" && item.id.hasSuffix(suffix) ? String(item.id.dropLast(11)) : item.id)
      let start = item.startDate ?? item.date, end = item.endDate ?? item.date
      if var span = spans[key] {
        if start < span.start { span.start = start; span.time = item.startTime ?? "" }
        span.end = max(span.end, end)
        spans[key] = span
      } else {
        spans[key] = CalendarSpan(key: key, title: item.title, color: item.colorKey, allDay: item.isAllDay, start: start, end: end, time: item.startTime ?? "")
      }
    }
    let ordered = spans.values.sorted {
      let aMulti = $0.start != $0.end, bMulti = $1.start != $1.end
      if aMulti != bMulti { return aMulti }
      if $0.allDay != $1.allDay { return $0.allDay }
      if $0.start != $1.start { return $0.start < $1.start }
      if $0.time != $1.time { return $0.time < $1.time }
      if $0.title != $1.title { return $0.title.localizedCompare($1.title) == .orderedAscending }
      return $0.key < $1.key
    }
    var result: [WidgetWeek] = []
    var preferred: [String: Int] = [:]
    for index in 0..<6 {
      let week = Array(dates[(index * 7)..<(index * 7 + 7)])
      var occupied = Array(repeating: Array(repeating: false, count: 7), count: 3)
      var counts = Array(repeating: 0, count: 7)
      var segments: [WidgetSegment] = []
      for span in ordered where span.start <= week[6] && span.end >= week[0] {
        let first = week.firstIndex { $0 >= span.start }!
        let last = week.lastIndex { $0 <= span.end }!
        for column in first...last { counts[column] += 1 }
        let available = (0..<3).filter { lane in (first...last).allSatisfy { !occupied[lane][$0] } }
        guard let lane = preferred[span.key].flatMap({ available.contains($0) ? $0 : nil }) ?? available.first else { continue }
        for column in first...last { occupied[lane][column] = true }
        segments.append(WidgetSegment(occurrenceKey: span.key, title: span.title, colorKey: span.color, startColumn: first, columnSpan: last - first + 1, lane: lane, continuesBefore: span.start < week[0], continuesAfter: span.end > week[6]))
      }
      let hidden = (0..<7).map { column in counts[column] - segments.filter { $0.startColumn <= column && $0.startColumn + $0.columnSpan > column }.count }
      result.append(WidgetWeek(dates: week, segments: segments, eventCounts: counts, overflow: hidden))
      preferred = Dictionary(uniqueKeysWithValues: segments.map { ($0.occurrenceKey, $0.lane) })
    }
    return result
  }
}

struct WidgetCoverage: Decodable {
  let first: String
  let last: String
  func includes(_ month: String) -> Bool { first <= month && month <= last }
}
struct WidgetPayload: Decodable {
  let schemaVersion: Int
  let signedIn: Bool
  let generatedAt: String
  let calendarUrl: String
  let items: [WidgetItem]
  let holidays: [WidgetItem]
  let coverage: WidgetCoverage?
  // Skip legacy snapshot bodies. The old v1 writer queried this month and next.
  struct LegacyEntry: Decodable {}
  let timeline: [LegacyEntry]?
  var bounds: WidgetCoverage? {
    guard signedIn else { return nil }
    if let coverage = coverage { return coverage }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard timeline?.isEmpty == false, let date = formatter.date(from: generatedAt) else { return nil }
    let first = SingaporeClock.format(date, "yyyy-MM")
    return WidgetCoverage(first: first, last: SingaporeClock.shift(first, 1))
  }
}
struct CalendarEntry: TimelineEntry {
  let date: Date
  let day: String
  let dateLabel: String
  let month: WidgetMonth
  let signedIn: Bool
  let today: [WidgetItem]
  let emptyText: String
  let calendarUrl: String
}

enum SingaporeClock {
  static var calendar: Calendar {
    var value = Calendar(identifier: .gregorian)
    value.timeZone = TimeZone(identifier: "Asia/Singapore")!
    value.locale = Locale(identifier: "en_GB")
    return value
  }
  static func format(_ date: Date, _ pattern: String) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_GB")
    formatter.calendar = calendar
    formatter.timeZone = calendar.timeZone
    formatter.dateFormat = pattern
    return formatter.string(from: date)
  }
  static func first(_ month: String) -> Date? {
    guard month.count == 7, let year = Int(month.prefix(4)), let number = Int(month.suffix(2)),
          (1...12).contains(number), let date = calendar.date(from: DateComponents(year: year, month: number, day: 1)),
          format(date, "yyyy-MM") == month else { return nil }
    return date
  }
  static func shift(_ month: String, _ delta: Int) -> String {
    guard let date = first(month), let next = calendar.date(byAdding: .month, value: delta, to: date) else { return month }
    return format(next, "yyyy-MM")
  }
  static func grid(_ key: String, _ bounds: WidgetCoverage?, _ items: [WidgetItem]) -> WidgetMonth {
    let cal = calendar
    let start = first(key)!
    let sunday = cal.date(byAdding: .day, value: 1 - cal.component(.weekday, from: start), to: start)!
    let days = (0..<42).map { offset -> WidgetDay in
      let date = cal.date(byAdding: .day, value: offset, to: sunday)!
      let iso = format(date, "yyyy-MM-dd")
      return WidgetDay(date: iso, day: cal.component(.day, from: date), inMonth: iso.hasPrefix(key))
    }
    let available = bounds?.includes(key) == true
    let visible = items.filter { available && $0.date <= days[41].date && ($0.endDate ?? $0.date) >= days[0].date }
    let weeks = CalendarMonthLayout.weeks(days.map(\.date), visible).filter { week in week.dates.contains { $0.hasPrefix(key) } }
    return WidgetMonth(key: key, available: available,
      previous: bounds?.includes(shift(key, -1)) == true, next: bounds?.includes(shift(key, 1)) == true,
      label: format(start, "MMMM yyyy"), days: days, weeks: weeks)
  }
}

enum CalendarStorage {
  static var container: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "CalendarWidgetAppGroup") as? String else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
  }
  static var navigation: URL? { container?.appendingPathComponent("calendar-month.json") }
  static func load() -> WidgetPayload? {
    guard let url = container?.appendingPathComponent("calendar-widget.json"),
      let data = try? Data(contentsOf: url), let value = try? JSONDecoder().decode(WidgetPayload.self, from: data), value.schemaVersion == 1 else { return nil }
    return value
  }
  static func pinned() -> String? {
    guard let url = navigation, let data = try? Data(contentsOf: url),
          let key = try? JSONDecoder().decode(String.self, from: data), SingaporeClock.first(key) != nil else { return nil }
    return key
  }
}

// StaticConfiguration has no public per-instance ID. Serialize changes to
// the one pin shared by this app variant's medium and large widgets.
@available(iOS 17.0, *)
struct CalendarMonthIntent: AppIntent {
  static var title: LocalizedStringResource = "Browse Calendar month"
  static var openAppWhenRun: Bool = false
  static var isDiscoverable: Bool = false
  @Parameter(title: "Month offset") var offset: Int

  init() {}
  init(_ offset: Int) { self.offset = offset }

  @MainActor
  func perform() async throws -> some IntentResult {
    guard var url = CalendarStorage.navigation else { return .result() }
    if offset == 0 {
      if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
    } else if (offset == -1 || offset == 1), let bounds = CalendarStorage.load()?.bounds {
      let current = CalendarStorage.pinned() ?? SingaporeClock.format(Date(), "yyyy-MM")
      let target = SingaporeClock.shift(current, offset)
      if bounds.includes(target) {
        try JSONEncoder().encode(target).write(to: url, options: .atomic)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
      }
    }
    WidgetCenter.shared.reloadTimelines(ofKind: "BubuDuduCalendar")
    return .result()
  }
}

struct CalendarProvider: TimelineProvider {
  func entries(_ now: Date, _ payload: WidgetPayload?, _ count: Int, _ family: WidgetFamily) -> [CalendarEntry] {
    let cal = SingaporeClock.calendar
    let midnight = cal.startOfDay(for: now)
    let bounds = payload?.bounds
    let pin = family == .systemSmall || bounds == nil ? nil : CalendarStorage.pinned()
    let items = payload?.signedIn == true ? (payload?.items ?? []) + (payload?.holidays ?? []) : []
    let fallback = Bundle.main.object(forInfoDictionaryKey: "CalendarWidgetURL") as? String ?? "bubududu://calendar-widget"
    // Swift arrays are copy-on-write. Build each distinct grid just once per
    // timeline, retaining neither the payload nor other months in its entries.
    var grids: [String: WidgetMonth] = [:]
    return (0..<count).map { offset in
      let date = offset == 0 ? now : cal.date(byAdding: .day, value: offset, to: midnight)!
      let day = SingaporeClock.format(date, "yyyy-MM-dd")
      let current = String(day.prefix(7))
      let key = pin ?? current
      if grids[key] == nil { grids[key] = SingaporeClock.grid(key, bounds, family == .systemSmall ? [] : items) }
      let synced = bounds?.includes(current) == true
      let signedIn = payload?.signedIn == true
      var today: [WidgetItem] = []
      if family == .systemSmall && synced {
        today = items.filter { item in
          let last = item.occurrenceKey == nil ? (item.endDate ?? item.date) : item.date
          return item.date <= day && day <= last
        }.sorted {
          if $0.isAllDay != $1.isAllDay { return $0.isAllDay }
          let a = $0.date < day ? "00:00" : ($0.startTime ?? "")
          let b = $1.date < day ? "00:00" : ($1.startTime ?? "")
          if a != b { return a < b }
          return $0.title == $1.title ? $0.id < $1.id : $0.title < $1.title
        }
      }
      let message = !signedIn ? "Open BubuDudu to view your calendar" : synced ? "No events planned!" : "Open BubuDudu to sync"
      return CalendarEntry(date: date, day: day, dateLabel: SingaporeClock.format(date, "EEE d MMMM"),
        month: grids[key]!, signedIn: signedIn, today: Array(today.prefix(2)), emptyText: message, calendarUrl: payload?.calendarUrl ?? fallback)
    }
  }
  func placeholder(in context: Context) -> CalendarEntry { entries(Date(), nil, 1, context.family)[0] }
  func getSnapshot(in context: Context, completion: @escaping (CalendarEntry) -> Void) {
    completion(entries(Date(), context.isPreview ? nil : CalendarStorage.load(), 1, context.family)[0])
  }
  func getTimeline(in context: Context, completion: @escaping (Timeline<CalendarEntry>) -> Void) {
    let now = Date()
    let cal = SingaporeClock.calendar
    let next = cal.date(byAdding: .day, value: 35, to: cal.startOfDay(for: now))!
    completion(Timeline(entries: entries(now, CalendarStorage.load(), 35, context.family), policy: .after(next)))
  }
}

private struct GridMetrics {
  let row: CGFloat
  var dense: Bool { row < 29 }
  var lanes: Int { row >= 62 ? 3 : row >= 45 ? 2 : 1 }
  var dateHeight: CGFloat { row >= 66 ? 18 : row >= 47 ? 16 : 14 }
  var stride: CGFloat { min(23, floor((row - dateHeight - 1) / CGFloat(lanes))) }
  var titleSize: CGFloat { stride >= 18 ? 12 : stride >= 15 ? 11 : 10 }
}

struct CalendarWidgetView: View {
  let entry: CalendarEntry
  @Environment(\.widgetFamily) var family
  var large: Bool { family == .systemLarge }
  var month: WidgetMonth { entry.month }
  func itemURL(_ date: String) -> URL { URL(string: entry.calendarUrl + "?date=" + date)! }
  func font(_ size: CGFloat, bold: Bool = false) -> Font { .custom(bold ? "Raleway-Bold" : "Raleway-Regular", fixedSize: size) }

  @available(iOS 17.0, *)
  func arrow(_ previous: Bool, _ height: CGFloat) -> some View {
    let enabled = previous ? month.previous : month.next
    return Button(intent: CalendarMonthIntent(previous ? -1 : 1)) {
      Image(systemName: previous ? "chevron.left" : "chevron.right")
        .font(.system(size: large ? 16 : 13, weight: .semibold))
        .frame(width: 38, height: height).contentShape(Rectangle())
    }.buttonStyle(.plain).disabled(!enabled).opacity(enabled ? 1 : 0.3)
      .accessibilityLabel(previous ? "Previous month" : "Next month")
  }

  @ViewBuilder
  func header(_ height: CGFloat) -> some View {
    let label = Text(month.label).font(font(large ? 18 : 14, bold: true)).lineLimit(1)
    if #available(iOS 17.0, *) {
      HStack(spacing: 0) {
        arrow(true, height)
        Button(intent: CalendarMonthIntent(0)) {
          label.frame(maxWidth: .infinity).frame(height: height).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(month.label + ", return to current month")
        arrow(false, height)
      }
    } else {
      label.frame(maxWidth: .infinity).frame(height: height)
    }
  }

  private func dayCell(_ week: WidgetWeek, _ column: Int, _ cell: CGFloat, _ metrics: GridMetrics) -> some View {
    let date = week.dates[column]
    let day = month.days.first { $0.date == date }!
    let hidden = week.hidden(column, lanes: metrics.lanes)
    let count = hidden > 0 ? " +\(hidden)" : ""
    let segment = week.segments.first { $0.lane < metrics.lanes && $0.startColumn <= column && $0.startColumn + $0.columnSpan > column }
    return Link(destination: itemURL(date)) {
      VStack(spacing: 0) {
        if metrics.dense, let segment = segment {
          HStack(spacing: 1) {
            Text("\(day.day)").font(font(10, bold: true)).fixedSize()
            Text(segment.title).font(font(10)).lineLimit(1).truncationMode(.tail)
              .frame(maxWidth: .infinity, alignment: .leading).frame(height: min(16, metrics.row - 1))
              .foregroundColor(WidgetPalette.eventText(segment.colorKey))
              .background(WidgetPalette.semantic(segment.colorKey)).cornerRadius(3)
            if hidden > 0 { Text("+\(hidden)").font(font(9)).fixedSize() }
          }.frame(width: cell, height: metrics.row - 1).clipped()
        } else {
          Text("\(day.day)" + count).font(font(hidden > 0 ? 10 : metrics.dateHeight - 3, bold: true))
            .lineLimit(1).minimumScaleFactor(0.8).frame(height: metrics.dense ? metrics.row - 1 : metrics.dateHeight)
          Spacer(minLength: 0)
        }
      }.frame(width: cell, height: metrics.row - 1).contentShape(Rectangle())
        .background(day.date == entry.day ? WidgetPalette.yellow : Color.clear).cornerRadius(5)
    }.foregroundColor(day.inMonth ? WidgetPalette.darkGreenText : WidgetPalette.gray)
      .accessibilityLabel("\(date), \(week.eventCounts[column]) events, \(hidden) more")
  }

  private func bar(_ segment: WidgetSegment, _ cell: CGFloat, _ metrics: GridMetrics) -> some View {
    let multi = segment.columnSpan > 1 || segment.continuesBefore || segment.continuesAfter
    return Text(segment.title).font(font(metrics.titleSize)).lineLimit(1).truncationMode(.tail)
      .padding(.horizontal, 2)
      .frame(width: CGFloat(segment.columnSpan) * cell - 2, height: metrics.stride - 1, alignment: multi ? .center : .leading)
      .foregroundColor(WidgetPalette.eventText(segment.colorKey))
      .background(WidgetPalette.semantic(segment.colorKey)).cornerRadius(3)
      .offset(x: CGFloat(segment.startColumn) * cell + 1, y: metrics.dateHeight + CGFloat(segment.lane) * metrics.stride)
      .allowsHitTesting(false)
  }

  func grid(_ size: CGSize) -> some View {
    let cell = size.width / 7
    let head: CGFloat = large ? 33 : 23
    let weekday: CGFloat = large ? 17 : 13
    let metrics = GridMetrics(row: (size.height - head - weekday) / CGFloat(max(1, month.weeks.count)))
    return VStack(spacing: 0) {
      header(head)
      if month.available {
        HStack(spacing: 0) {
          ForEach(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], id: \.self) { label in
            Text(label).font(font(large ? 12 : 10, bold: true)).frame(width: cell)
          }
        }.frame(height: weekday)
        ForEach(month.weeks) { week in
          Rectangle().fill(WidgetPalette.darkGreenText.opacity(0.15)).frame(height: 1)
          ZStack(alignment: .topLeading) {
            HStack(spacing: 0) {
              ForEach(0..<7, id: \.self) { column in dayCell(week, column, cell, metrics) }
            }
            if !metrics.dense {
              ForEach(week.segments.filter { $0.lane < metrics.lanes }) { segment in bar(segment, cell, metrics) }
            }
          }.frame(width: size.width, height: metrics.row - 1, alignment: .topLeading).clipped()
        }
      } else {
        Text("Open BubuDudu to sync this month").font(font(12)).padding(.top, 8)
      }
    }
  }

  var agenda: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(entry.dateLabel).font(font(14, bold: true)).lineLimit(1)
      if entry.today.isEmpty { Text(entry.emptyText).font(font(12)) }
      ForEach(entry.today) { item in
        HStack(spacing: 6) {
          RoundedRectangle(cornerRadius: 2).fill(WidgetPalette.semantic(item.colorKey)).frame(width: 4)
          VStack(alignment: .leading, spacing: 2) {
            Text(item.title).font(font(12, bold: true)).lineLimit(1)
            Text(item.timeLabel(entry.day)).font(font(10)).foregroundColor(WidgetPalette.brownText).lineLimit(1)
          }
        }.frame(height: 28)
      }
    }
  }

  var content: some View {
    GeometryReader { geometry in
      if family == .systemSmall { agenda }
      else if entry.signedIn { grid(geometry.size) }
      else { Text(entry.emptyText).font(font(12)) }
    }.foregroundColor(WidgetPalette.darkGreenText).widgetURL(URL(string: entry.calendarUrl))
  }
  var body: some View {
    if #available(iOS 17.0, *) {
      content.padding(family == .systemSmall ? 14 : 8).containerBackground(WidgetPalette.backgroundPink, for: .widget)
    }
    else { content.padding(10).background(WidgetPalette.backgroundPink) }
  }
}

@main
struct BubuDuduCalendar: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "BubuDuduCalendar", provider: CalendarProvider()) { CalendarWidgetView(entry: $0) }
      .configurationDisplayName("BubuDudu Calendar")
      .description("Our plans and Singapore public holidays.")
      .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
      .contentMarginsDisabled()
  }
}
