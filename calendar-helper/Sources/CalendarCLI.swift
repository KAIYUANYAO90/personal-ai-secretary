import EventKit
import Foundation

struct Command: Decodable {
    let command: String
    let calendar: String?
    let title: String?
    let notes: String?
    let location: String?
    let agent_id: String?
    let start_at: String?
    let end_at: String?
    let all_day: Bool?
    let id: String?
}

struct CalendarInfo: Encodable {
    let id: String
    let title: String
    let writable: Bool
    let type: String
}

struct EventInfo: Encodable {
    let id: String
    let title: String
    let start_at: String
    let end_at: String
    let all_day: Bool
    let location: String?
    let notes: String?
    let calendar_id: String
    let calendar_title: String
}

struct Response: Encodable {
    let ok: Bool
    let error: String?
    let event_id: String?
    let title: String?
    let calendar_title: String?
    let calendars: [CalendarInfo]?
    let events: [EventInfo]?
    let event: EventInfo?

    init(
        ok: Bool = true,
        error: String? = nil,
        event_id: String? = nil,
        title: String? = nil,
        calendar_title: String? = nil,
        calendars: [CalendarInfo]? = nil,
        events: [EventInfo]? = nil,
        event: EventInfo? = nil
    ) {
        self.ok = ok
        self.error = error
        self.event_id = event_id
        self.title = title
        self.calendar_title = calendar_title
        self.calendars = calendars
        self.events = events
        self.event = event
    }
}

enum HelperError: LocalizedError {
    case invalidInput(String)
    case accessDenied
    case calendarNotFound(String)
    case eventNotFound(String)
    case invalidDate(String)
    case missingField(String)

    var errorDescription: String? {
        switch self {
        case .invalidInput(let m): return "Invalid input: \(m)"
        case .accessDenied: return "Calendar access was denied"
        case .calendarNotFound(let n): return "Writable calendar not found: \(n)"
        case .eventNotFound(let id): return "Event not found: \(id)"
        case .invalidDate(let v): return "Invalid ISO-8601 date: \(v)"
        case .missingField(let f): return "Missing required field: \(f)"
        }
    }
}

func parseISO8601(_ value: String) throws -> Date {
    let f1 = ISO8601DateFormatter()
    f1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f1.date(from: value) { return d }
    let f2 = ISO8601DateFormatter()
    f2.formatOptions = [.withInternetDateTime]
    if let d = f2.date(from: value) { return d }
    throw HelperError.invalidDate(value)
}

func iso8601(_ date: Date) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f.string(from: date)
}

func calendarTypeLabel(_ type: EKCalendarType) -> String {
    switch type {
    case .local: return "local"
    case .calDAV: return "caldav"
    case .exchange: return "exchange"
    case .subscription: return "subscription"
    case .birthday: return "birthday"
    @unknown default: return "other"
    }
}

func eventInfo(_ ev: EKEvent) -> EventInfo {
    EventInfo(
        id: ev.eventIdentifier ?? "",
        title: ev.title ?? "",
        start_at: iso8601(ev.startDate),
        end_at: iso8601(ev.endDate),
        all_day: ev.isAllDay,
        location: ev.location,
        notes: ev.notes,
        calendar_id: ev.calendar.calendarIdentifier,
        calendar_title: ev.calendar.title
    )
}

func resolveTargetCalendar(named name: String?, in store: EKEventStore) throws -> EKCalendar {
    let writable = store.calendars(for: .event).filter { $0.allowsContentModifications }
    if let name, !name.isEmpty {
        if let exact = writable.first(where: { $0.title == name }) {
            return exact
        }
    }
    if let def = store.defaultCalendarForNewEvents, def.allowsContentModifications {
        return def
    }
    if let first = writable.first {
        return first
    }
    throw HelperError.calendarNotFound(name ?? "default")
}

func execute(_ cmd: Command, with store: EKEventStore) throws -> Response {
    switch cmd.command {
    case "list_calendars":
        let list = store.calendars(for: .event).map {
            CalendarInfo(
                id: $0.calendarIdentifier,
                title: $0.title,
                writable: $0.allowsContentModifications,
                type: calendarTypeLabel($0.type)
            )
        }
        return Response(calendars: list)

    case "list_events":
        guard let startStr = cmd.start_at, let endStr = cmd.end_at else {
            throw HelperError.missingField("start_at / end_at")
        }
        let start = try parseISO8601(startStr)
        let end = try parseISO8601(endStr)
        let allCals = store.calendars(for: .event)
        let pred = store.predicateForEvents(withStart: start, end: end, calendars: allCals)
        let events = store.events(matching: pred)
            .sorted(by: { $0.startDate < $1.startDate })
            .map { eventInfo($0) }
        return Response(events: events)

    case "create_event":
        guard let title = cmd.title, !title.isEmpty else {
            throw HelperError.missingField("title")
        }
        guard let startStr = cmd.start_at, let endStr = cmd.end_at else {
            throw HelperError.missingField("start_at / end_at")
        }
        let start = try parseISO8601(startStr)
        let end = try parseISO8601(endStr)
        let cal = try resolveTargetCalendar(named: cmd.calendar, in: store)

        let ev = EKEvent(eventStore: store)
        ev.calendar = cal
        ev.title = title
        ev.startDate = start
        ev.endDate = end > start ? end : start.addingTimeInterval(3600)
        ev.isAllDay = cmd.all_day ?? false
        if let loc = cmd.location, !loc.isEmpty {
            ev.location = loc
        }
        var noteParts: [String] = []
        if let agentID = cmd.agent_id, !agentID.isEmpty {
            noteParts.append("[personal-agent-id:\(agentID)]")
        }
        if let notes = cmd.notes, !notes.isEmpty {
            noteParts.append(notes)
        }
        ev.notes = noteParts.isEmpty ? nil : noteParts.joined(separator: "\n\n")
        try store.save(ev, span: .thisEvent, commit: true)
        return Response(
            event_id: ev.eventIdentifier,
            title: ev.title,
            calendar_title: cal.title,
            event: eventInfo(ev)
        )

    case "get_event":
        guard let id = cmd.id, !id.isEmpty else {
            throw HelperError.missingField("id")
        }
        guard let ev = store.event(withIdentifier: id) else {
            throw HelperError.eventNotFound(id)
        }
        return Response(event: eventInfo(ev))

    case "delete_event":
        guard let id = cmd.id, !id.isEmpty else {
            throw HelperError.missingField("id")
        }
        guard let ev = store.event(withIdentifier: id) else {
            throw HelperError.eventNotFound(id)
        }
        let title = ev.title
        try store.remove(ev, span: .thisEvent, commit: true)
        return Response(event_id: id, title: title)

    default:
        throw HelperError.invalidInput("Unknown command: \(cmd.command)")
    }
}

func write(_ response: Response) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    if let data = try? encoder.encode(response), let text = String(data: data, encoding: .utf8) {
        print(text)
    } else {
        print(#"{"error":"Failed to encode response","ok":false}"#)
    }
}

let input = FileHandle.standardInput.readDataToEndOfFile()

Task { @MainActor in
    let store = EKEventStore()
    do {
        let cmd = try JSONDecoder().decode(Command.self, from: input)
        let granted = try await store.requestFullAccessToEvents()
        guard granted else {
            throw HelperError.accessDenied
        }
        let resp = try execute(cmd, with: store)
        write(resp)
        exit(0)
    } catch {
        write(Response(ok: false, error: error.localizedDescription))
        exit(1)
    }
}

RunLoop.main.run()
