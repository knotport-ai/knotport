import Foundation

enum ChatInboxRoute: Hashable {
    case conversation(String)
    case bot(String)
}

enum ChatInboxCandidate {
    case conversation(ConversationSummary)
    case bot(BotSummary, latest: HostBotChatEntry?, unread: Int)
    case worker(HostActiveWorkerSnapshot, lastActivityAt: Date?, unread: Int)

    var title: String {
        switch self {
        case .conversation(let conversation): conversation.title
        case .bot(let bot, _, _): bot.name
        case .worker(let worker, _, _): worker.title
        }
    }

    var preview: String {
        switch self {
        case .conversation(let conversation): conversation.lastMessagePreview
        case .bot(_, let latest, _): latest?.text ?? ""
        case .worker(let worker, _, _): worker.summary
        }
    }

    var unreadCount: Int {
        switch self {
        case .conversation(let conversation): conversation.unreadCount
        case .bot(_, _, let unread), .worker(_, _, let unread): unread
        }
    }

    var badgeCount: Int {
        if case .conversation(let conversation) = self, conversation.isMuted { return 0 }
        return unreadCount
    }

    var lastActivityAt: Date? {
        switch self {
        case .conversation(let conversation): conversation.lastActivityAt
        case .bot(_, let latest, _): latest?.createdAt
        case .worker(_, let date, _): date
        }
    }

    var route: ChatInboxRoute? {
        switch self {
        case .conversation(let conversation): .conversation(conversation.id)
        case .bot(let bot, _, _): .bot(bot.id)
        case .worker: nil
        }
    }

    static func inbox(from candidates: [Self], matching query: String = "", pinnedBotId: String? = nil) -> [Self] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let pinnedRoute = pinnedBotId.map(ChatInboxRoute.bot)
        return candidates
            .filter { candidate in
                guard candidate.route != nil, candidate.lastActivityAt != nil || candidate.route == pinnedRoute else { return false }
                return search.isEmpty || candidate.title.localizedCaseInsensitiveContains(search)
                    || candidate.preview.localizedCaseInsensitiveContains(search)
            }
            .sorted { lhs, rhs in
                if lhs.route == pinnedRoute { return rhs.route != pinnedRoute }
                if rhs.route == pinnedRoute { return false }
                let leftDate = lhs.lastActivityAt ?? .distantPast
                let rightDate = rhs.lastActivityAt ?? .distantPast
                if leftDate == rightDate { return lhs.title.localizedStandardCompare(rhs.title) == .orderedAscending }
                return leftDate > rightDate
            }
    }

    static func newBotTargets(from candidates: [Self], matching query: String = "") -> [BotSummary] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return candidates.compactMap { candidate in
            guard case .bot(let bot, _, _) = candidate else { return nil }
            guard search.isEmpty || bot.name.localizedCaseInsensitiveContains(search) else { return nil }
            return bot
        }
        .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }
}
