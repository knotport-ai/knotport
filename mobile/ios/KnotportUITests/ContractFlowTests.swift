import XCTest

@MainActor
final class ContractFlowTests: XCTestCase {
    private let endpoint = URL(string: "http://127.0.0.1:18732")!

    func testChatAndGatewaysAcrossMacDisconnection() async throws {
        continueAfterFailure = false
        let pairings: [String] = try await get("test/pairing")
        let app = XCUIApplication()
        app.launchEnvironment["KNOTPORT_CONTRACT_PAIRINGS"] = pairings.joined(separator: ",")
        app.launch()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 25))

        // The development app uses an isolated bundle and a loopback-only service.
        if app.buttons["Sign in"].firstMatch.exists {
            app.buttons["Sign in"].firstMatch.tap()
        } else {
            app.tabBars.buttons["Settings"].tap()
            let signIn = app.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", "Sign in")).firstMatch
            XCTAssertTrue(signIn.waitForExistence(timeout: 10))
            signIn.tap()
        }
        let email = app.textFields["Email address"]
        XCTAssertTrue(email.waitForExistence(timeout: 10))
        email.tap()
        email.typeText("owner@example.invalid")
        let password = app.secureTextFields["Password"]
        password.tap()
        password.typeText("synthetic-password")
        app.buttons["account-sign-in-submit"].tap()
        let systemAlert = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.firstMatch
        if systemAlert.waitForExistence(timeout: 4), systemAlert.buttons["Don’t Allow"].exists {
            systemAlert.buttons["Don’t Allow"].tap()
        } else if systemAlert.exists && systemAlert.buttons["Allow"].exists {
            systemAlert.buttons["Allow"].tap()
        }

        app.tabBars.buttons["Dashboard"].tap()
        let task = app.descendants(matching: .any)["gateway-task-checklist"].firstMatch
        XCTAssertTrue(task.waitForExistence(timeout: 25))
        let notes = app.descendants(matching: .any)["gateway-task-notes"].firstMatch
        XCTAssertTrue(notes.waitForExistence(timeout: 25))
        let initial = try await waitForState { $0.streams == [1, 1] }
        try await capture("dashboard-connected", app: app)

        try await trigger("test/gap")
        let replay = try await waitForState { $0.subscriptions[0] > initial.subscriptions[0] }
        XCTAssertEqual(replay.snapshots, initial.snapshots)
        try await trigger("test/reset")
        let gapReset = try await waitForState { $0.snapshots[0] >= 2 && $0.streams == [1, 1] }
        XCTAssertEqual(gapReset.snapshots[1], 1)
        XCTAssertTrue(task.exists)

        try await trigger("test/mac-offline")
        let offline = app.descendants(matching: .any)["gateway-offline-2b440d66-03ad-4f60-b7c2-7bde29531ae0"].firstMatch
        XCTAssertTrue(offline.waitForExistence(timeout: 25))
        XCTAssertTrue(notes.exists)
        try await capture("dashboard-lost-connection", app: app)

        app.buttons["dashboard-activity"].tap()
        let question = app.descendants(matching: .any)["gateway-attention-format"].firstMatch
        XCTAssertTrue(question.waitForExistence(timeout: 10))
        question.tap()
        for choice in ["Brief", "Tests", "Fixes"] { app.buttons[choice].tap() }
        app.buttons["Send answer"].tap()
        _ = try await waitForState { $0.applied[1] == 1 }
        app.navigationBars.buttons.firstMatch.tap()
        let line = app.descendants(matching: .any)["gateway-attention-bot-item-attention:notes:7:line:1"].firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 10))
        line.tap()
        let answer = app.descendants(matching: .any)["gateway-free-text"].firstMatch
        answer.tap()
        answer.typeText("Riley")
        app.buttons["Send answer"].tap()
        _ = try await waitForState { $0.applied[1] == 2 }
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.descendants(matching: .any)["gateway-attention-bot-item-attention:notes:7:line:0"].firstMatch.exists)
        let decision = app.descendants(matching: .any)["gateway-attention-approval"].firstMatch
        XCTAssertTrue(decision.waitForExistence(timeout: 10))
        decision.tap()
        app.buttons["Approve release"].tap()
        XCTAssertTrue(app.staticTexts["Pending on Cedar Mac"].waitForExistence(timeout: 10))
        _ = try await waitForState { $0.queued == 1 }
        try await capture("pending-action", app: app)

        app.buttons["Cancel pending action"].tap()
        XCTAssertTrue(app.staticTexts["Cancelled"].waitForExistence(timeout: 10))
        _ = try await waitForState { $0.cancelled == 1 }
        app.buttons["Approve release"].tap()
        _ = try await waitForState { $0.queued == 2 }

        app.tabBars.buttons["Chat"].tap()
        func row(_ text: String) -> XCUIElement {
            app.buttons.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        }
        XCTAssertTrue(row("Super").waitForExistence(timeout: 10))
        XCTAssertTrue(row("Riley Harper").exists)
        XCTAssertTrue(row("Release Planning").exists)
        try await capture("chat", app: app)
        row("Riley Harper").tap()
        XCTAssertTrue(app.staticTexts["Earlier account chat history"].waitForExistence(timeout: 10))
        _ = try await waitForState { $0.read == 2 }
        let message = app.descendants(matching: .any)["chat-composer"].firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 10))
        message.tap()
        message.typeText("Sent from the iPhone")
        app.buttons["Send message"].firstMatch.tap()
        _ = try await waitForState { $0.sent == 1 }

        app.buttons["Back"].firstMatch.tap()
        try await trigger("test/incoming")
        _ = try await waitForState { $0.chatConnections >= 2 }
        XCTAssertTrue(row("The Mac is offline and chat still works.").waitForExistence(timeout: 15))
        row("Release Planning").tap()
        XCTAssertTrue(app.staticTexts["I added the final checklist."].waitForExistence(timeout: 10))
        let composer = app.descendants(matching: .any)["chat-composer"].firstMatch
        composer.tap()
        composer.typeText("Group reply from the iPhone")
        app.buttons["Send message"].firstMatch.tap()
        _ = try await waitForState { $0.sent == 2 }
        // Conversation detail hides the tab bar while the composer is visible.
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(app.tabBars.buttons["Dashboard"].waitForExistence(timeout: 10))
        try await trigger("test/mac-online")
        let final = try await waitForState { $0.applied[0] == 1 }
        XCTAssertEqual(final.begun, 1)
        XCTAssertEqual(final.snapshots[0], 2)
        _ = try await waitForState { $0.streams == [1, 1] }
        app.tabBars.buttons["Dashboard"].tap()
        XCTAssertTrue(app.staticTexts["Applied on Cedar Mac"].waitForExistence(timeout: 15))
        XCTAssertFalse(offline.exists)
        app.navigationBars.buttons.firstMatch.tap()
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(task.waitForExistence(timeout: 10))
        task.tap()
        app.descendants(matching: .any)["gateway-open-bot-chat"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["The first draft is ready."].waitForExistence(timeout: 10))
        let followUp = app.descendants(matching: .any)["bot-composer"].firstMatch
        followUp.tap()
        followUp.typeText("Please add dates.")
        app.buttons["Send message"].tap()
        _ = try await waitForState { $0.applied[0] == 2 }
        XCTAssertTrue(app.staticTexts["Please add dates."].waitForExistence(timeout: 10))
        app.navigationBars.buttons.firstMatch.tap()
        app.navigationBars.buttons.firstMatch.tap()
        app.descendants(matching: .any)["gateway-new-task"].firstMatch.tap()
        let instruction = app.descendants(matching: .any)["gateway-instruction"].firstMatch
        XCTAssertTrue(instruction.waitForExistence(timeout: 10))
        instruction.tap()
        instruction.typeText("Prepare the release summary")
        app.buttons["gateway-start-task"].tap()
        _ = try await waitForState { $0.applied[0] == 3 }
        XCTAssertTrue(app.descendants(matching: .any)["gateway-task-release-summary"].firstMatch.waitForExistence(timeout: 10))
    }

    private struct ServiceState: Decodable {
        let sent: Int
        let queued: Int
        let cancelled: Int
        let begun: Int
        let streams: [Int]
        let subscriptions: [Int]
        let snapshots: [Int]
        let applied: [Int]
        let read: Int
        let chatConnections: Int
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        let (bytes, response) = try await URLSession.shared.data(from: endpoint.appending(path: path))
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        return try JSONDecoder().decode(T.self, from: bytes)
    }

    private func trigger(_ path: String) async throws {
        let _: [String: String] = try await get(path)
    }

    private func waitForState(_ predicate: (ServiceState) -> Bool) async throws -> ServiceState {
        let deadline = Date.now.addingTimeInterval(20)
        while true {
            let state: ServiceState = try await get("test/state")
            if predicate(state) { return state }
            guard Date.now < deadline else {
                XCTFail("The expected service state did not arrive.")
                return state
            }
            try await Task.sleep(for: .milliseconds(250))
        }
    }

    private func capture(_ name: String, app: XCUIApplication) async throws {
        let returnTab = name == "chat" ? "Chat" : "Dashboard"
        for style in ["Light", "Dark"] {
            app.tabBars.buttons["Settings"].tap()
            let option = app.segmentedControls.buttons[style].firstMatch
            for _ in 0..<3 where !option.isHittable { app.swipeUp() }
            XCTAssertTrue(option.waitForExistence(timeout: 5))
            option.tap()
            XCTAssertTrue(option.isSelected)
            app.tabBars.buttons[returnTab].tap()
            try await Task.sleep(for: .milliseconds(500))
            let shot = XCTAttachment(screenshot: app.screenshot())
            shot.name = name + "-" + style.lowercased()
            shot.lifetime = .keepAlways
            add(shot)
        }
    }
}
