import EventKit
import Foundation

struct Command: Decodable {
    let command: String
    let name: String?
    let list: String?
    let title: String?
    let notes: String?
    let agent_id: String?
    let due_at: String?
    let remind_at: String?
    let priority: Int?
    let id: String?
}

struct Response: Encodable {
    let ok: Bool
    let error: String?
    let list_id: String?
    let reminder_id: String?
    let title: String?
    let completed: Bool?
    let lists: [ListInfo]?
    let reminder: ReminderInfo?

    init(
        ok: Bool = true,
        error: String? = nil,
        list_id: String? = nil,
        reminder_id: String? = nil,
        title: String? = nil,
        completed: Bool? = nil,
        lists: [ListInfo]? = nil,
        reminder: ReminderInfo? = nil
    ) {
        self.ok = ok
        self.error = error
        self.list_id = list_id
        self.reminder_id = reminder_id
        self.title = title
        self.completed = completed
        self.lists = lists
        self.reminder = reminder
    }
}

struct ListInfo: Encodable {
    let id: String
    let title: String
}

struct ReminderInfo: Encodable {
    let id: String
    let title: String
    let notes: String?
    let completed: Bool
    let list_id: String
    let list_title: String
    let due_at: String?
    let remind_at: String?
    let priority: Int
}

enum HelperError: LocalizedError {
    case invalidInput(String)
    case accessDenied
    case listNotFound(String)
    case reminderNotFound(String)
    case invalidDate(String)
    case missingField(String)

    var errorDescription: String? {
        switch self {
        case .invalidInput(let message):
            return "Invalid input: \(message)"
        case .accessDenied:
            return "Reminders access was denied"
        case .listNotFound(let name):
            return "Reminders list not found: \(name)"
        case .reminderNotFound(let id):
            return "Reminder not found: \(id)"
        case .invalidDate(let value):
            return "Invalid ISO-8601 date: \(value)"
        case .missingField(let name):
            return "Missing required field: \(name)"
        }
    }
}

func parseISO8601(_ value: String) throws -> Date {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = fractional.date(from: value) {
        return date
    }

    let standard = ISO8601DateFormatter()
    standard.formatOptions = [.withInternetDateTime]
    if let date = standard.date(from: value) {
        return date
    }

    throw HelperError.invalidDate(value)
}

func iso8601(_ date: Date?) -> String? {
    guard let date else { return nil }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.string(from: date)
}

func findList(named name: String, in store: EKEventStore) -> EKCalendar? {
    store.calendars(for: .reminder).first(where: { $0.title == name })
}

func defaultReminderSource(in store: EKEventStore) -> EKSource? {
    if let defaultCalendar = store.defaultCalendarForNewReminders() {
        return defaultCalendar.source
    }
    return store.sources.first(where: { $0.sourceType == .calDAV })
        ?? store.sources.first(where: { $0.sourceType == .local })
        ?? store.sources.first
}

func ensureList(named name: String, in store: EKEventStore) throws -> EKCalendar {
    if let existing = findList(named: name, in: store) {
        return existing
    }

    let calendar = EKCalendar(for: .reminder, eventStore: store)
    calendar.title = name

    guard let source = defaultReminderSource(in: store) else {
        throw HelperError.invalidInput("No writable Reminders source is available")
    }
    calendar.source = source

    try store.saveCalendar(calendar, commit: true)
    return calendar
}

func reminderInfo(_ reminder: EKReminder) -> ReminderInfo {
    let dueDate: Date?
    if let components = reminder.dueDateComponents {
        dueDate = Calendar.current.date(from: components)
    } else {
        dueDate = nil
    }

    let remindDate = reminder.alarms?.compactMap(\.absoluteDate).sorted().first

    return ReminderInfo(
        id: reminder.calendarItemIdentifier,
        title: reminder.title ?? "",
        notes: reminder.notes,
        completed: reminder.isCompleted,
        list_id: reminder.calendar.calendarIdentifier,
        list_title: reminder.calendar.title,
        due_at: iso8601(dueDate),
        remind_at: iso8601(remindDate),
        priority: reminder.priority
    )
}

func execute(_ command: Command, with store: EKEventStore) async throws -> Response {
    switch command.command {
    case "list_lists":
        let lists = store.calendars(for: .reminder).map {
            ListInfo(id: $0.calendarIdentifier, title: $0.title)
        }
        return Response(lists: lists)

    case "ensure_list":
        guard let name = command.name, !name.isEmpty else {
            throw HelperError.missingField("name")
        }
        let list = try ensureList(named: name, in: store)
        return Response(list_id: list.calendarIdentifier, title: list.title)

    case "create":
        guard let listName = command.list, !listName.isEmpty else {
            throw HelperError.missingField("list")
        }
        guard let title = command.title, !title.isEmpty else {
            throw HelperError.missingField("title")
        }

        let list = try ensureList(named: listName, in: store)
        let reminder = EKReminder(eventStore: store)

        reminder.calendar = list
        reminder.title = title

        var noteParts: [String] = []
        if let agentID = command.agent_id, !agentID.isEmpty {
            noteParts.append("[personal-agent-id:\(agentID)]")
        }
        if let notes = command.notes, !notes.isEmpty {
            noteParts.append(notes)
        }
        reminder.notes = noteParts.isEmpty ? nil : noteParts.joined(separator: "\n\n")

        if let dueValue = command.due_at, !dueValue.isEmpty {
            let dueDate = try parseISO8601(dueValue)
            var components = Calendar.current.dateComponents(
                [.year, .month, .day, .hour, .minute, .second],
                from: dueDate
            )
            components.calendar = Calendar.current
            components.timeZone = TimeZone.current
            reminder.dueDateComponents = components
        }

        if let remindValue = command.remind_at, !remindValue.isEmpty {
            let remindDate = try parseISO8601(remindValue)
            reminder.alarms = [EKAlarm(absoluteDate: remindDate)]
        }

        if let priority = command.priority {
            reminder.priority = max(0, min(9, priority))
        }

        try store.save(reminder, commit: true)
        return Response(
            reminder_id: reminder.calendarItemIdentifier,
            title: reminder.title,
            completed: reminder.isCompleted
        )

    case "get":
        guard let id = command.id, !id.isEmpty else {
            throw HelperError.missingField("id")
        }
        guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
            throw HelperError.reminderNotFound(id)
        }
        return Response(reminder: reminderInfo(reminder))

    case "delete":
        guard let id = command.id, !id.isEmpty else {
            throw HelperError.missingField("id")
        }
        guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
            throw HelperError.reminderNotFound(id)
        }
        let title = reminder.title
        try store.remove(reminder, commit: true)
        return Response(reminder_id: id, title: title)

    default:
        throw HelperError.invalidInput("Unknown command: \(command.command)")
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
        let decoder = JSONDecoder()
        let command = try decoder.decode(Command.self, from: input)

        let granted = try await store.requestFullAccessToReminders()
        guard granted else {
            throw HelperError.accessDenied
        }

        let response = try await execute(command, with: store)
        write(response)
        exit(0)
    } catch {
        write(Response(ok: false, error: error.localizedDescription))
        exit(1)
    }
}

RunLoop.main.run()
