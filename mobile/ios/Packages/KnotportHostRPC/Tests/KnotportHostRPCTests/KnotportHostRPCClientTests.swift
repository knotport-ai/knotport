import CryptoKit
import Foundation
import Testing
@testable import KnotportHostRPC

@Suite("KnotportHostRPCClient & Offline Queue")
struct KnotportHostRPCClientTests {
    private func waitFor(
        timeout: Duration = .seconds(3),
        condition: @Sendable () async -> Bool
    ) async -> Bool {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() {
                return true
            }
            try? await Task.sleep(for: .milliseconds(15))
        }
        return await condition()
    }

    @Test("Decodes host snapshot, bots, chat history, Needs you items, decisions, workers, files, and events")
    func typedRPCSurface() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        let profile = await env.makeProfile(identityKey: deviceKey)

        let supervisor = HostTransportSupervisor(profile: profile, transport: env)
        let client = KnotportHostRPCClient(supervisor: supervisor)

        await supervisor.start()
        defer { Task { await supervisor.stop() } }

        // 1. Host snapshot with provider usage & auto-failover
        let snapshot = try await client.fetchHostSnapshot()
        #expect(snapshot.hostId == "host-mac-1")
        #expect(snapshot.machineName == "Example's MacBook Pro")
        #expect(snapshot.providers.count == 2)
        #expect(snapshot.providers.first?.provider == "claude")
        #expect(snapshot.autoFailover?.enabled == true)
        #expect(snapshot.autoFailover?.activeProvider == "claude")

        // 2. Bots list
        let bots = try await client.listBots()
        #expect(bots.count == 1)
        #expect(bots[0].id == "bot-kordi")
        #expect(bots[0].status == .needsYou)
        #expect(bots[0].needsYouCount == 1)

        // 3. Bot chat history
        let history = try await client.fetchBotChatHistory(botId: "bot-kordi", cursor: nil)
        #expect(history.botId == "bot-kordi")
        #expect(history.messages.count == 1)
        #expect(history.messages[0].text == "Morning digest is ready.")
        #expect(history.nextCursor == "cursor-2")
        #expect(history.hasMore)

        // 4. Send bot message
        let sent = try await client.sendBotMessage(
            botId: "bot-kordi",
            text: "Please check CI status.",
            attachments: [BotAttachment(fileName: "log.txt", mimeType: "text/plain", byteSize: 120)]
        )
        #expect(sent.status == .sent)
        #expect(sent.messageId != nil)

        // 5. List Bot items & submit "Needs you" quick-reply decision
        let itemPage = try await client.listBotItems(botId: "bot-kordi")
        #expect(itemPage.openItems.count == 1)
        let needsYouItem = try #require(itemPage.openItems.first)
        #expect(needsYouItem.needsOwnerDecision)
        #expect(needsYouItem.quickReplyOptions.count == 2)
        #expect(needsYouItem.quickReplyOptions[0].label == "Approve & publish")

        let decision = try await client.submitItemDecision(
            itemId: needsYouItem.id,
            optionIndex: 0,
            customReply: "Approved, go ahead and publish.",
            questionId: needsYouItem.questionId
        )
        #expect(decision.status == .sent)
        #expect(decision.itemId == "item-101")
        #expect(decision.eventId != nil)

        let calls = await env.recordedCalls
        let decisionCall = try #require(calls.last(where: { $0.method == "bots.items.owner.comment" }))
        let paramsJSON = try #require(decisionCall.paramsJSON)
        #expect(paramsJSON.contains("\"item\":\"item-101\""))
        #expect(paramsJSON.contains("\"optionIndex\":0"))
        #expect(paramsJSON.contains("\"questionId\":\"q-release\""))

        // 6. Active workers & Bot files
        let workers = try await client.listActiveWorkers()
        #expect(workers.count == 1)
        #expect(workers[0].state == .working)

        let files = try await client.listBotFiles(botId: "ws-kordi", path: "")
        #expect(files.map(\.name) == ["SOUL.md", "memory"])
        #expect(files[1].isDirectory)

        // 7. Streaming events
        let eventStream = await client.subscribeEvents()
        var iterator = eventStream.makeAsyncIterator()
        let firstEvent = try await iterator.next()
        #expect(firstEvent == .botActivity(botId: "bot-kordi", summary: "Synced"))
    }

    @Test("Never leaks raw internal RPC method names in user-facing error descriptions")
    func errorMappingSanitizesInternalMethodNames() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        let profile = await env.makeProfile(identityKey: deviceKey)

        await env.setCustomRPCHandler { method, _, _ in
            switch method {
            case "bots.items.owner.comment":
                return (false, [
                    "code": "internal_error",
                    "message": "bots.items.owner.comment failed because item lock timed out"
                ], false)
            case "orchestration.workerDockRead":
                return (false, [
                    "code": "method_not_found",
                    "message": "RPC method orchestration.workerDockRead is not supported"
                ], false)
            default:
                return (true, [:], false)
            }
        }

        let supervisor = HostTransportSupervisor(profile: profile, transport: env)
        let client = KnotportHostRPCClient(supervisor: supervisor)
        await supervisor.start()
        defer { Task { await supervisor.stop() } }

        do {
            _ = try await client.submitItemDecision(itemId: "item-101", optionIndex: 0)
            Issue.record("Expected hostRefused error")
        } catch let error as HostRPCError {
            let description = try #require(error.errorDescription)
            #expect(!description.contains("bots.items.owner.comment"))
            #expect(!description.contains("bots."))
        }

        do {
            _ = try await client.listActiveWorkers()
            Issue.record("Expected hostRefused error")
        } catch let error as HostRPCError {
            let description = try #require(error.errorDescription)
            #expect(!description.contains("orchestration.workerDockRead"))
            #expect(description.contains("newer version"))
        }
    }

    @Test("Queues messages and item decisions while Mac is offline and flushes automatically on reconnect")
    func offlineQueueFlushesOnReconnect() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        await env.setLANReachable(false)
        await env.setRelayPeerOffline(true)
        let profile = await env.makeProfile(identityKey: deviceKey)

        let config = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(150),
            relayConnectTimeout: .milliseconds(250),
            backoffBase: .milliseconds(50),
            backoffFloor: .milliseconds(30),
            backoffCeiling: .milliseconds(100)
        )
        let supervisor = HostTransportSupervisor(profile: profile, transport: env, configuration: config)
        let queue = PendingBotCommandQueue()
        let client = KnotportHostRPCClient(supervisor: supervisor, offlineQueue: queue)

        await client.startAutoFlush()
        await supervisor.start()
        defer {
            Task {
                await client.stopAutoFlush()
                await supervisor.stop()
            }
        }

        #expect(await !supervisor.currentSnapshot().isConnected)

        // Compose a message and a Needs you decision while Mac is asleep/offline
        let msgReceipt = try await client.sendBotMessage(
            botId: "bot-kordi",
            text: "Queued while Mac slept",
            requestId: "req-offline-1"
        )
        #expect(msgReceipt.status == .queuedOffline)

        let decisionReceipt = try await client.submitItemDecision(
            itemId: "item-101",
            optionIndex: 1,
            customReply: "Hold until morning",
            requestId: "req-offline-2"
        )
        #expect(decisionReceipt.status == .queuedOffline)
        #expect(await queue.count() == 2)

        // Mac wakes up on LAN -> supervisor reconnects -> offline queue flushes automatically in FIFO order
        await env.setLANReachable(true)
        await supervisor.onAppDidBecomeActive()

        let flushed = await waitFor(timeout: .seconds(3)) {
            await queue.count() == 0
        }
        #expect(flushed)

        let calls = await env.recordedCalls
        let flushedMethods = calls.filter {
            $0.method == "agent.send" || $0.method == "bots.items.owner.comment"
        }
        #expect(flushedMethods.map(\.method) == ["agent.send", "bots.items.owner.comment"])
        #expect(flushedMethods[0].paramsJSON?.contains("req-offline-1") == true)
        #expect(flushedMethods[1].paramsJSON?.contains("req-offline-2") == true)
    }

    @Test("FilePendingBotCommandStore persists queued commands across restarts")
    func filePendingCommandStorePersistence() async throws {
        let tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("knotport-host-rpc-test-\(UUID().uuidString)", isDirectory: true)
        let storeURL = tempDir.appendingPathComponent("pending-commands.json")
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let store1 = FilePendingBotCommandStore(fileURL: storeURL)
        let queue1 = PendingBotCommandQueue(store: store1)
        let command = PendingBotCommand(
            id: "req-persist-1",
            hostId: "host-mac-1",
            kind: .sendBotMessage(botId: "bot-kordi", text: "Survive relaunch", attachments: [])
        )
        let inserted = try await queue1.enqueue(command)
        #expect(inserted)
        // Duplicate id is ignored
        #expect(try await !queue1.enqueue(command))

        // Reload in a brand-new queue instance backed by the same file
        let queue2 = PendingBotCommandQueue(store: FilePendingBotCommandStore(fileURL: storeURL))
        let loaded = await queue2.pendingCommands()
        #expect(loaded == [command])
    }
}
