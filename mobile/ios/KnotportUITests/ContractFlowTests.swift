import XCTest

@MainActor
final class ContractFlowTests: XCTestCase {
    private let endpoint = URL(string: "http://127.0.0.1:18732")!

    func testChatAndGatewaysAcrossMacDisconnection() async throws {
        let pairings: [String] = try await get("test/pairing")
        let app = XCUIApplication()
        app.launchEnvironment["KNOTPORT_CONTRACT_PAIRINGS"] = pairings.joined(separator: ",")
        app.launch()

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
        let task = app.staticTexts["Prepare release checklist"]
        XCTAssertTrue(task.waitForExistence(timeout: 25))
        XCTAssertTrue(app.staticTexts["Summarize test notes"].exists)
        capture("dashboard-connected", app: app)

        try await trigger("test/gap")
        let gapReset = try await waitForState { $0.snapshots[0] >= 2 }
        XCTAssertEqual(gapReset.snapshots[1], 1)
        XCTAssertTrue(task.exists)

        try await trigger("test/mac-offline")
        let offline = app.descendants(matching: .any)["gateway-offline-2b440d66-03ad-4f60-b7c2-7bde29531ae0"].firstMatch
        XCTAssertTrue(offline.waitForExistence(timeout: 25))
        XCTAssertTrue(app.staticTexts["Summarize test notes"].exists)
        capture("dashboard-lost-connection", app: app)

        app.buttons["dashboard-activity"].tap()
        let decision = app.staticTexts["Approve the release checklist"].firstMatch
        XCTAssertTrue(decision.waitForExistence(timeout: 10))
        decision.tap()
        app.buttons["Approve release"].tap()
        XCTAssertTrue(app.staticTexts["Pending on Cedar Mac"].waitForExistence(timeout: 10))
        _ = try await waitForState { $0.queued == 1 }
        capture("pending-action", app: app)

        app.buttons["Cancel pending action"].tap()
        XCTAssertTrue(app.staticTexts["Cancelled"].waitForExistence(timeout: 10))
        _ = try await waitForState { $0.cancelled == 1 }
        app.buttons["Approve release"].tap()
        _ = try await waitForState { $0.queued == 2 }

        app.tabBars.buttons["Chat"].tap()
        XCTAssertTrue(app.staticTexts["Super"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Riley Harper"].exists)
        XCTAssertTrue(app.staticTexts["Release Planning"].exists)
        capture("chat", app: app)
        app.staticTexts["Riley Harper"].tap()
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
        XCTAssertTrue(app.staticTexts["The Mac is offline and chat still works."].waitForExistence(timeout: 15))
        app.staticTexts["Release Planning"].tap()
        XCTAssertTrue(app.staticTexts["I added the final checklist."].waitForExistence(timeout: 10))
        let composer = app.descendants(matching: .any)["chat-composer"].firstMatch
        composer.tap()
        composer.typeText("Group reply from the iPhone")
        app.buttons["Send message"].firstMatch.tap()
        _ = try await waitForState { $0.sent == 2 }
        try await trigger("test/mac-online")
        let final = try await waitForState { $0.applied[0] == 1 }
        XCTAssertEqual(final.begun, 1)
        XCTAssertEqual(final.snapshots[0], 2)
    }

    private struct ServiceState: Decodable {
        let sent: Int
        let queued: Int
        let cancelled: Int
        let begun: Int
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

    private func capture(_ name: String, app: XCUIApplication) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
