import Foundation

enum PreviewData {
    static let primaryAccount = StoredAccountSession(
        accountId: "acct_alex_0001",
        knotportId: "sampleowner",
        displayName: "Alex",
        email: "alex@example.invalid",
        avatarSeed: "seed-alex",
        accessToken: "knotport_cs_preview_token",
        refreshToken: nil,
        expiresAt: "2027-01-01T00:00:00Z"
    )

    static let secondaryAccount = StoredAccountSession(
        accountId: "acct_studio_0002",
        knotportId: "knotport-lab",
        displayName: "Knotport Lab",
        email: "lab@example.invalid",
        avatarSeed: "seed-lab",
        accessToken: "knotport_cs_preview_lab",
        refreshToken: nil,
        expiresAt: "2027-01-01T00:00:00Z"
    )

    static let myCardTopics: [ProfileCardTopic] = ProfilePrivacySanitizer.sanitizeTopics([
        ProfileCardTopic(id: "topic-now", label: "Now", value: "Shipping Knotport for iPhone"),
        ProfileCardTopic(id: "topic-working", label: "Working on", value: "Liquid Glass chat & HostRPC"),
        ProfileCardTopic(id: "topic-interests", label: "Interests", value: "Local-first agents, SwiftUI, Rust"),
        ProfileCardTopic(id: "topic-help", label: "Can help", value: "Agent architecture & protocol design"),
    ])

    static func makeConversations() -> [ConversationSummary] {
        let now = Date()
        let releaseGroupMembers: [KnotportAvatarDescriptor] = [
            KnotportAvatarDescriptor(name: "Alex", seed: "seed-alex", kind: .person),
            KnotportAvatarDescriptor(name: "Maya", seed: "seed-maya", kind: .person),
            KnotportAvatarDescriptor(name: "Release Bot", seed: "bot-release-seed", kind: .bot),
            KnotportAvatarDescriptor(name: "Design Reviewer", seed: "bot-design-seed", kind: .bot),
        ]

        let researchGroupMembers: [KnotportAvatarDescriptor] = [
            KnotportAvatarDescriptor(name: "Alex", seed: "seed-alex", kind: .person),
            KnotportAvatarDescriptor(name: "Maya", seed: "seed-maya", kind: .person),
            KnotportAvatarDescriptor(name: "Kenji", seed: "seed-kenji", kind: .person),
            KnotportAvatarDescriptor(name: "Lin", seed: "seed-lin", kind: .person),
            KnotportAvatarDescriptor(name: "Index Bot", seed: "bot-index-seed", kind: .bot),
            KnotportAvatarDescriptor(name: "Paper Scout", seed: "bot-paper-seed", kind: .bot),
        ]

        let sharedBots: [ChatMentionTarget] = [
            ChatMentionTarget(
                id: "bot_release",
                displayName: "Release Bot",
                kind: .bot,
                seed: "bot-release-seed",
                ownerName: "Alex",
                botId: "bot_release",
                accountId: "acct_alex_0001",
                requiresFirstTimePermission: false
            ),
            ChatMentionTarget(
                id: "bot_design",
                displayName: "Design Reviewer",
                kind: .bot,
                seed: "bot-design-seed",
                ownerName: "Maya",
                botId: "bot_design",
                accountId: "acct_maya_0002",
                requiresFirstTimePermission: true
            ),
        ]

        let groupPeople: [ChatMentionTarget] = [
            ChatMentionTarget(
                id: "acct_maya_0002",
                displayName: "Maya",
                kind: .person,
                seed: "seed-maya",
                ownerName: nil,
                botId: nil,
                accountId: "acct_maya_0002",
                requiresFirstTimePermission: false
            ),
            ChatMentionTarget(
                id: "acct_kenji_0003",
                displayName: "Kenji",
                kind: .person,
                seed: "seed-kenji",
                ownerName: nil,
                botId: nil,
                accountId: "acct_kenji_0003",
                requiresFirstTimePermission: false
            ),
        ]

        return [
            ConversationSummary(
                id: "conv-dm-maya",
                kind: .direct,
                title: "Maya Chen",
                peerAccountId: "acct_maya_0002",
                avatarSeed: "seed-maya",
                mosaicMembers: [],
                lastMessagePreview: "The compact typography scale feels much sharper on iPhone.",
                lastActivityAt: now.addingTimeInterval(-180),
                unreadCount: 2,
                isPinned: true,
                isMuted: false,
                isPrivateP2P: true,
                isNewlyConnectedEmptyDM: false,
                membersCount: 2,
                botMentionTargets: [sharedBots[0], sharedBots[1]],
                personMentionTargets: [groupPeople[0]],
                threads: [],
                activeThreadId: nil,
                lastReadSequence: 12
            ),
            ConversationSummary(
                id: "conv-group-release",
                kind: .group,
                title: "iOS Foundation Release",
                peerAccountId: nil,
                avatarSeed: "group-release",
                mosaicMembers: releaseGroupMembers,
                lastMessagePreview: "Release Bot · Alex: Build passed all unit tests on iOS 27 Simulator.",
                lastActivityAt: now.addingTimeInterval(-420),
                unreadCount: 1,
                isPinned: true,
                isMuted: false,
                isPrivateP2P: false,
                isNewlyConnectedEmptyDM: false,
                membersCount: 4,
                botMentionTargets: sharedBots,
                personMentionTargets: groupPeople,
                threads: [
                    GroupThreadSummary(
                        id: "thread-main",
                        title: "Main room",
                        createdAt: now.addingTimeInterval(-86_400),
                        messageCount: 14,
                        unreadCount: 0
                    ),
                    GroupThreadSummary(
                        id: "thread-glass",
                        title: "Liquid Glass QA",
                        createdAt: now.addingTimeInterval(-7_200),
                        messageCount: 5,
                        unreadCount: 1
                    ),
                ],
                activeThreadId: "thread-main",
                lastReadSequence: 24
            ),
            ConversationSummary(
                id: "conv-group-research",
                kind: .group,
                title: "Network & Protocols",
                peerAccountId: nil,
                avatarSeed: "group-research",
                mosaicMembers: researchGroupMembers,
                lastMessagePreview: "Kenji: Custom domain DNS verification is live on staging.",
                lastActivityAt: now.addingTimeInterval(-5_400),
                unreadCount: 0,
                isPinned: false,
                isMuted: false,
                isPrivateP2P: false,
                isNewlyConnectedEmptyDM: false,
                membersCount: 6,
                botMentionTargets: sharedBots,
                personMentionTargets: groupPeople,
                threads: [
                    GroupThreadSummary(
                        id: "thread-net-main",
                        title: "Main room",
                        createdAt: now.addingTimeInterval(-172_800),
                        messageCount: 8,
                        unreadCount: 0
                    ),
                ],
                activeThreadId: "thread-net-main",
                lastReadSequence: 8
            ),
            ConversationSummary(
                id: "conv-dm-lin",
                kind: .direct,
                title: "Lin Park",
                peerAccountId: "acct_lin_0004",
                avatarSeed: "seed-lin",
                mosaicMembers: [],
                lastMessagePreview: "Connected on Knotport",
                lastActivityAt: now.addingTimeInterval(-14_400),
                unreadCount: 0,
                isPinned: false,
                isMuted: false,
                isPrivateP2P: false,
                isNewlyConnectedEmptyDM: true,
                membersCount: 2,
                botMentionTargets: [sharedBots[0]],
                personMentionTargets: [],
                threads: [],
                activeThreadId: nil,
                lastReadSequence: 0
            ),
        ]
    }

    static func makeMessagesByConversation() -> [String: [ChatMessage]] {
        let now = Date()
        return [
            "conv-dm-maya": [
                ChatMessage(
                    id: "msg-dm-1",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 1,
                    authorKind: .system,
                    authorAccountId: "acct_maya_0002",
                    authorName: "System",
                    authorSeed: "system",
                    kind: .event,
                    text: "Maya invited Design Reviewer",
                    createdAt: now.addingTimeInterval(-2_400),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-dm-2",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 2,
                    authorKind: .peer,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Maya Chen",
                    authorSeed: "seed-maya",
                    kind: .text,
                    text: "Just checked the inline header and 13.5pt row titles. Removing Large Titles makes the 5-tab chrome feel much calmer.",
                    createdAt: now.addingTimeInterval(-1_800),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-dm-3",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 3,
                    authorKind: .me,
                    authorAccountId: "acct_alex_0001",
                    authorName: "Alex",
                    authorSeed: "seed-alex",
                    kind: .text,
                    text: "Agreed — I also removed the fixed timestamp below bubbles so tapping reveals it on demand.",
                    createdAt: now.addingTimeInterval(-1_200),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-dm-4",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 4,
                    authorKind: .peer,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Maya Chen",
                    authorSeed: "seed-maya",
                    kind: .voice,
                    text: "",
                    createdAt: now.addingTimeInterval(-600),
                    deliveryState: .read,
                    voiceAttachment: VoiceMessageAttachment(
                        id: "voice-maya-1",
                        durationMs: 7_400,
                        waveformSamples: [
                            0.22, 0.38, 0.65, 0.82, 0.54, 0.30, 0.44, 0.78,
                            0.91, 0.66, 0.41, 0.28, 0.55, 0.73, 0.85, 0.60,
                            0.35, 0.49, 0.72, 0.88, 0.62, 0.40, 0.31, 0.52,
                            0.68, 0.46, 0.33, 0.25, 0.39, 0.51, 0.34, 0.20,
                        ],
                        transcript: nil,
                        localFileURL: nil
                    )
                ),
                ChatMessage(
                    id: "msg-dm-5",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 5,
                    authorKind: .bot,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Design Reviewer",
                    authorSeed: "bot-design-seed",
                    botOwnerName: "Maya",
                    kind: .botReply,
                    text: "Checked contrast across Light and Dark appearance modes. All compact text roles pass AA legibility.",
                    createdAt: now.addingTimeInterval(-240),
                    deliveryState: .read,
                    isPinned: true
                ),
                ChatMessage(
                    id: "msg-dm-6",
                    conversationId: "conv-dm-maya",
                    conversationSequence: 6,
                    authorKind: .peer,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Maya Chen",
                    authorSeed: "seed-maya",
                    kind: .text,
                    text: "The compact typography scale feels much sharper on iPhone.",
                    createdAt: now.addingTimeInterval(-180),
                    deliveryState: .delivered
                ),
            ],
            "conv-group-release": [
                ChatMessage(
                    id: "msg-grp-1",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 1,
                    authorKind: .system,
                    authorAccountId: "acct_alex_0001",
                    authorName: "System",
                    authorSeed: "system",
                    kind: .event,
                    text: "Alex invited Release Bot",
                    createdAt: now.addingTimeInterval(-3_600),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-grp-2",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 2,
                    authorKind: .me,
                    authorAccountId: "acct_alex_0001",
                    authorName: "Alex",
                    authorSeed: "seed-alex",
                    kind: .handoff,
                    text: "Verify XcodeGen schemes and run iOS 27 Simulator tests",
                    createdAt: now.addingTimeInterval(-900),
                    deliveryState: .read,
                    handoff: HandoffCardPayload(
                        handoffId: "ho-100",
                        senderName: "Alex",
                        senderSeed: "seed-alex",
                        senderKind: .person,
                        receiverBotName: "Release Bot",
                        receiverBotSeed: "bot-release-seed",
                        subject: "Verify iOS 27 Simulator build & unit tests",
                        brief: "Generate apps/ios/Knotport.xcodeproj with XcodeGen, verify dual-scheme isolation (Knotport Dev vs Knotport), and confirm zero telemetry dependencies.",
                        workingSeconds: 18,
                        sanitizedToolStep: "Running Swift Testing suite",
                        isCompleted: false
                    )
                ),
                ChatMessage(
                    id: "msg-grp-3",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 3,
                    authorKind: .bot,
                    authorAccountId: "acct_alex_0001",
                    authorName: "Release Bot",
                    authorSeed: "bot-release-seed",
                    botOwnerName: "Alex",
                    kind: .botReply,
                    text: "Build passed all unit tests on iOS 27 Simulator. Both Knotport Dev and KnotportShareExtension compiled cleanly.",
                    createdAt: now.addingTimeInterval(-420),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-grp-3b",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 4,
                    authorKind: .bot,
                    authorAccountId: "acct_alex_0001",
                    authorName: "Release Bot",
                    authorSeed: "bot-release-seed",
                    botOwnerName: "Alex",
                    kind: .botReply,
                    text: "Tailscale CGNAT and *.ts.net MagicDNS endpoints are verified on HostTransportSupervisor.",
                    createdAt: now.addingTimeInterval(-390),
                    deliveryState: .read
                ),
                ChatMessage(
                    id: "msg-grp-3c",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 5,
                    authorKind: .peer,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Maya Chen",
                    authorSeed: "seed-maya",
                    kind: .text,
                    text: "Love how delicate the 3-piece floating Liquid Glass bar feels over the canvas now.",
                    createdAt: now.addingTimeInterval(-260),
                    deliveryState: .read,
                    replyToMessageId: "msg-grp-3",
                    replyToPreviewText: "Build passed all unit tests on iOS 27 Simulator.",
                    replyToAuthorName: "Release Bot · Alex"
                ),
                ChatMessage(
                    id: "msg-grp-3d",
                    conversationId: "conv-group-release",
                    threadId: "thread-main",
                    conversationSequence: 6,
                    authorKind: .me,
                    authorAccountId: "acct_alex_0001",
                    authorName: "Alex",
                    authorSeed: "seed-alex",
                    kind: .text,
                    text: "Shipping this polish pass tonight — ready for TestFlight once Settings checks pass.",
                    createdAt: now.addingTimeInterval(-140),
                    deliveryState: .delivered
                ),
                ChatMessage(
                    id: "msg-grp-4",
                    conversationId: "conv-group-release",
                    threadId: "thread-glass",
                    conversationSequence: 4,
                    authorKind: .peer,
                    authorAccountId: "acct_maya_0002",
                    authorName: "Maya Chen",
                    authorSeed: "seed-maya",
                    kind: .text,
                    text: "Composer glass radius at 22pt matches the system keyboard sheet nicely.",
                    createdAt: now.addingTimeInterval(-300),
                    deliveryState: .delivered
                ),
            ],
            "conv-group-research": [
                ChatMessage(
                    id: "msg-res-1",
                    conversationId: "conv-group-research",
                    threadId: "thread-net-main",
                    conversationSequence: 1,
                    authorKind: .peer,
                    authorAccountId: "acct_kenji_0003",
                    authorName: "Kenji",
                    authorSeed: "seed-kenji",
                    kind: .text,
                    text: "Custom domain DNS verification is live on staging.",
                    createdAt: now.addingTimeInterval(-5_400),
                    deliveryState: .read
                ),
            ],
            "conv-dm-lin": [],
        ]
    }

    static func makeBots() -> [BotSummary] {
        [
            BotSummary(
                id: "bot_release",
                name: "Release Bot",
                ownerName: "Alex",
                seed: "bot-release-seed",
                agentKind: "claude",
                status: .needsYou,
                activeWorkerSummary: "Waiting for approval to tag iOS foundation milestone",
                lastActivityLabel: "2m ago",
                hostOnline: true,
                items: [
                    BotWorkspaceItem(
                        id: "item-1",
                        title: "Verify XcodeGen project & schemes",
                        status: .inProgress,
                        updatedLabel: "2m ago",
                        detail: "Checking Knotport Dev and Knotport bundle isolation."
                    ),
                    BotWorkspaceItem(
                        id: "item-2",
                        title: "Publish static release notes snapshot",
                        status: .needsYou,
                        updatedLabel: "5m ago",
                        detail: "Ready to upload HTML snapshot after your sign-off."
                    ),
                ],
                files: [
                    BotFileEntry(id: "file-1", name: "project.yml", kindLabel: "YAML", sizeLabel: "6.4 KB", modifiedLabel: "Just now"),
                    BotFileEntry(id: "file-2", name: "release-checklist.md", kindLabel: "Markdown", sizeLabel: "2.1 KB", modifiedLabel: "14m ago"),
                ]
            ),
            BotSummary(
                id: "bot_architect",
                name: "Protocol Architect",
                ownerName: "Alex",
                seed: "bot-arch-seed",
                agentKind: "codex",
                status: .inProgress,
                activeWorkerSummary: "Auditing /v2/chat sync cursor invariants",
                lastActivityLabel: "Just now",
                hostOnline: true,
                items: [
                    BotWorkspaceItem(
                        id: "item-3",
                        title: "Wire contract parity audit",
                        status: .inProgress,
                        updatedLabel: "Just now",
                        detail: "Validating snake_case fields for conversations and sync events."
                    ),
                ],
                files: [
                    BotFileEntry(id: "file-3", name: "CloudModels.swift", kindLabel: "Swift", sizeLabel: "11.2 KB", modifiedLabel: "4m ago"),
                ]
            ),
            BotSummary(
                id: "bot_scribe",
                name: "Field Scribe",
                ownerName: "Alex",
                seed: "bot-scribe-seed",
                agentKind: "claude",
                status: .waiting,
                activeWorkerSummary: "Idle on Alex's MacBook Pro",
                lastActivityLabel: "1h ago",
                hostOnline: true,
                items: [
                    BotWorkspaceItem(
                        id: "item-4",
                        title: "Weekly digest summary",
                        status: .waiting,
                        updatedLabel: "1h ago",
                        detail: "Scheduled for Friday 09:00."
                    ),
                ],
                files: [
                    BotFileEntry(id: "file-4", name: "notes-summary.txt", kindLabel: "Text", sizeLabel: "1.4 KB", modifiedLabel: "1h ago"),
                ]
            ),
        ]
    }

    static func makeBotDecisions() -> [BotDecisionCard] {
        let now = Date()
        return [
            BotDecisionCard(
                id: "dec-1",
                botId: "bot_release",
                botName: "Release Bot",
                botSeed: "bot-release-seed",
                title: "Approve static snapshot publish?",
                summary: "Release Bot prepared the iOS Foundation changelog snapshot (18 KB, CSP-safe HTML) for docs.knotport.dev.",
                options: [
                    BotDecisionOption(id: "approve", label: "Approve publish", isPrimary: true),
                    BotDecisionOption(id: "hold", label: "Hold for review", isPrimary: false),
                ],
                resolvedOptionLabel: nil,
                createdAt: now.addingTimeInterval(-300)
            ),
            BotDecisionCard(
                id: "dec-2",
                botId: "bot_architect",
                botName: "Protocol Architect",
                botSeed: "bot-arch-seed",
                title: "Allow Maya to mention Release Bot in DMs?",
                summary: "Maya mentioned Release Bot in a direct chat for the first time.",
                options: [
                    BotDecisionOption(id: "allow", label: "Allow member", isPrimary: true),
                    BotDecisionOption(id: "owner", label: "Owner only", isPrimary: false),
                ],
                resolvedOptionLabel: nil,
                createdAt: now.addingTimeInterval(-1_100)
            ),
        ]
    }

    static func makeNetworkResources() -> [NetworkResourceSummary] {
        let now = Date()
        let sampleHTML = """
        <!doctype html>
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            body { font-family: -apple-system, sans-serif; margin: 20px; color: #18181b; background: #fafafa; line-height: 1.5; }
            .card { background: #fff; border: 1px solid #e4e4e7; border-radius: 14px; padding: 16px; }
            h1 { font-size: 17px; margin: 0 0 6px; }
            p { font-size: 13.5px; color: #52525b; margin: 0 0 12px; }
            .pill { display: inline-block; font-size: 11px; padding: 3px 8px; border-radius: 999px; background: #f4f4f5; color: #27272a; margin-right: 6px; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>Knotport iOS Field Guide</h1>
            <p>Sandboxed static snapshot served with strict Content-Security-Policy and no JavaScript execution.</p>
            <span class="pill">Static snapshot</span>
            <span class="pill">Verified domain</span>
          </div>
        </body>
        </html>
        """

        return [
            NetworkResourceSummary(
                id: "res-coffee-store",
                slug: "roast-collective",
                title: "Roast Collective",
                summary: "Small-batch single-origin beans with instant agent checkout and pickup windows.",
                publisherName: "Roast Collective",
                publisherHandle: "@roast",
                category: .storeCommerce,
                deliveryInterfaces: [.ucp, .mcp, .web],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: false,
                customDomain: "roast.knotport.net",
                customDomainStatus: .verified,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: sampleHTML,
                snapshotUpdatedLabel: "Updated 12m ago",
                analytics: NetworkResourceAnalytics(
                    totalViews: 1_248,
                    toolInvocations: 412,
                    uniqueCallers: 186,
                    dailyCounts: [44, 62, 58, 79, 95, 112, 128],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-720)
            ),
            NetworkResourceSummary(
                id: "res-studio-booking",
                slug: "kyoto-photo-studio",
                title: "Kyoto Portrait Studio",
                summary: "Real-time studio room booking and deposit confirmation for agents and guests.",
                publisherName: "Kenji Sato",
                publisherHandle: "@kenji",
                category: .bookingAppointment,
                deliveryInterfaces: [.ucp, .skill],
                visibilityLabel: "Contacts",
                isOwnedByCurrentUser: false,
                customDomain: nil,
                customDomainStatus: .none,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: nil,
                snapshotUpdatedLabel: nil,
                analytics: NetworkResourceAnalytics(
                    totalViews: 318,
                    toolInvocations: 94,
                    uniqueCallers: 47,
                    dailyCounts: [12, 14, 18, 16, 21, 19, 24],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-3_600)
            ),
            NetworkResourceSummary(
                id: "res-swift-mcp",
                slug: "swift-release-skill",
                title: "Swift Release Audit",
                summary: "Automated XcodeGen, entitlement hygiene, and Simulator test triage over MCP & Skill.",
                publisherName: "Alex",
                publisherHandle: "@sampleowner",
                category: .skillMCP,
                deliveryInterfaces: [.skill, .mcp],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: true,
                customDomain: "audit.knotport.dev",
                customDomainStatus: .verified,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: nil,
                snapshotUpdatedLabel: nil,
                analytics: NetworkResourceAnalytics(
                    totalViews: 842,
                    toolInvocations: 635,
                    uniqueCallers: 129,
                    dailyCounts: [52, 74, 81, 90, 108, 115, 115],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-1_800)
            ),
            NetworkResourceSummary(
                id: "res-flight-api",
                slug: "skyline-flight-api",
                title: "Skyline Live Flight & Gate API",
                summary: "Real-time departure boards, delay alerts, and rebooking quotes for personal agents.",
                publisherName: "Skyline Labs",
                publisherHandle: "@skyline",
                category: .saasAPI,
                deliveryInterfaces: [.mcp, .web],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: false,
                customDomain: "api.skyline.knotport.net",
                customDomainStatus: .verified,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: nil,
                snapshotUpdatedLabel: nil,
                analytics: NetworkResourceAnalytics(
                    totalViews: 910,
                    toolInvocations: 512,
                    uniqueCallers: 204,
                    dailyCounts: [55, 68, 72, 81, 88, 96, 102],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-2_400)
            ),
            NetworkResourceSummary(
                id: "res-field-guide",
                slug: "ios-field-guide",
                title: "Knotport iOS Field Guide",
                summary: "Hosted documentation snapshot covering sync cursors, dual voice mode, and P2P verification.",
                publisherName: "Alex",
                publisherHandle: "@sampleowner",
                category: .docsKnowledge,
                deliveryInterfaces: [.web, .mcp],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: true,
                customDomain: "docs.knotport.dev",
                customDomainStatus: .pending,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: sampleHTML,
                snapshotUpdatedLabel: "Updated 8m ago",
                analytics: NetworkResourceAnalytics(
                    totalViews: 2_190,
                    toolInvocations: 204,
                    uniqueCallers: 390,
                    dailyCounts: [180, 240, 290, 310, 360, 395, 415],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-480)
            ),
            NetworkResourceSummary(
                id: "res-design-kit",
                slug: "liquid-glass-kit",
                title: "Liquid Glass Spec Site",
                summary: "Static hosted landing page with token tables and accessible contrast specs.",
                publisherName: "Maya Chen",
                publisherHandle: "@maya",
                category: .pageSite,
                deliveryInterfaces: [.web],
                visibilityLabel: "Unlisted link",
                isOwnedByCurrentUser: false,
                customDomain: "glass.mayachen.design",
                customDomainStatus: .verified,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: sampleHTML,
                snapshotUpdatedLabel: "Updated 1h ago",
                analytics: NetworkResourceAnalytics(
                    totalViews: 504,
                    toolInvocations: 18,
                    uniqueCallers: 88,
                    dailyCounts: [30, 42, 60, 75, 89, 102, 106],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-4_200)
            ),
            NetworkResourceSummary(
                id: "res-media-pack",
                slug: "press-media-bundle",
                title: "Press Assets & Logos",
                summary: "Curated vector marks, screenshots, and brand guidelines for partners.",
                publisherName: "Knotport",
                publisherHandle: "@knotport",
                category: .filesMedia,
                deliveryInterfaces: [.web, .skill],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: false,
                customDomain: nil,
                customDomainStatus: .none,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: nil,
                snapshotUpdatedLabel: nil,
                analytics: NetworkResourceAnalytics(
                    totalViews: 615,
                    toolInvocations: 54,
                    uniqueCallers: 142,
                    dailyCounts: [40, 55, 70, 90, 110, 120, 130],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-9_600)
            ),
            NetworkResourceSummary(
                id: "res-swift-notes",
                slug: "swift6-concurrency-notes",
                title: "Swift 6.2 Concurrency Field Notes",
                summary: "Practical actor isolation checklists, Sendable audits, and Swift Testing patterns.",
                publisherName: "Lin Park",
                publisherHandle: "@lin",
                category: .docsKnowledge,
                deliveryInterfaces: [.web, .skill],
                visibilityLabel: "Public",
                isOwnedByCurrentUser: false,
                customDomain: nil,
                customDomainStatus: .none,
                dnsTarget: "edge.knotport.network",
                snapshotHTML: sampleHTML,
                snapshotUpdatedLabel: "Updated 3h ago",
                analytics: NetworkResourceAnalytics(
                    totalViews: 428,
                    toolInvocations: 66,
                    uniqueCallers: 91,
                    dailyCounts: [18, 26, 35, 42, 51, 58, 62],
                    updatedLabel: "Last 7 days"
                ),
                updatedAt: now.addingTimeInterval(-11_200)
            ),
        ]
    }

    static func makeActivityItems() -> [ActivityInboxItem] {
        [
            ActivityInboxItem(
                id: "act-dec-1",
                kind: .botDecision,
                title: "Release Bot needs your decision",
                subtitle: "Approve static snapshot publish for docs.knotport.dev?",
                actorName: "Release Bot",
                actorSeed: "bot-release-seed",
                actorKind: .bot,
                timestampLabel: "5m",
                decisionId: "dec-1"
            ),
            ActivityInboxItem(
                id: "act-req-1",
                kind: .contactRequest,
                title: "Alex Rivera wants to connect",
                subtitle: "“Hey Alex, let's test the private P2P session on iPhone.”",
                actorName: "Alex Rivera",
                actorSeed: "seed-alex",
                actorKind: .person,
                timestampLabel: "22m"
            ),
            ActivityInboxItem(
                id: "act-grp-1",
                kind: .groupInvite,
                title: "Invited to SwiftUI Craft Guild",
                subtitle: "Maya Chen invited you · 5 people, 2 Bots",
                actorName: "Maya Chen",
                actorSeed: "seed-maya",
                actorKind: .person,
                timestampLabel: "1h"
            ),
            ActivityInboxItem(
                id: "act-men-1",
                kind: .mention,
                title: "Mentioned in iOS Foundation Release",
                subtitle: "Maya Chen: @Alex check the floating composer padding on SE",
                actorName: "Maya Chen",
                actorSeed: "seed-maya",
                actorKind: .person,
                timestampLabel: "2h",
                conversationId: "conv-group-release"
            ),
            ActivityInboxItem(
                id: "act-run-1",
                kind: .workerRun,
                title: "2 workers running on Alex's MacBook Pro",
                subtitle: "Release Bot · Protocol Architect · LAN (6 ms)",
                actorName: "Protocol Architect",
                actorSeed: "bot-arch-seed",
                actorKind: .bot,
                timestampLabel: "Live"
            ),
        ]
    }
}
