import XCTest
@testable import KnotportComputerUseMacOSCore

final class PermissionSettingsTests: XCTestCase {
    func testRejectedDeepLinkFailsSetup() {
        for permission in PermissionKind.allCases {
            XCTAssertFalse(permission.openSettings { _ in false })
        }
    }

    func testAcceptedDeepLinksTargetTheSelectedPane() {
        XCTAssertTrue(PermissionKind.accessibility.openSettings { url in
            url.query == "Privacy_Accessibility"
        })
        XCTAssertTrue(PermissionKind.screenshots.openSettings { url in
            url.query == "Privacy_ScreenCapture"
        })
    }

    func testSettingsScanUsesBothFrontmostIdentifiers() {
        let running: [String: [pid_t]] = [
            "com.apple.systempreferences": [41], "com.apple.SystemSettings": [42], "other": [43]
        ]
        XCTAssertEqual(PermissionSettingsWindow.processIDs { running[$0] ?? [] }, [41, 42])
    }

    func testTargetedSetupExpiresWhenSettingsNeverAppearsOrStaysCovered() {
        for visible: Bool? in [nil, false] {
            var tracker = PermissionSettingsWindow()
            XCTAssertFalse(tracker.shouldTerminate(visible: visible, targeted: true, now: 1))
            XCTAssertFalse(tracker.shouldTerminate(visible: visible, targeted: true, now: 15))
            XCTAssertTrue(tracker.shouldTerminate(visible: visible, targeted: true, now: 16))
        }
    }

    func testVisibleSettingsResetsTheDeadlineAndClosingItEndsSetup() {
        var tracker = PermissionSettingsWindow()
        XCTAssertFalse(tracker.shouldTerminate(visible: nil, targeted: true, now: 1))
        XCTAssertFalse(tracker.shouldTerminate(visible: true, targeted: true, now: 14))
        XCTAssertFalse(tracker.shouldTerminate(visible: false, targeted: true, now: 17))
        XCTAssertFalse(tracker.shouldTerminate(visible: true, targeted: true, now: 31))
        XCTAssertTrue(tracker.shouldTerminate(visible: nil, targeted: true, now: 32))
    }

    func testFullSetupDoesNotExpireWhileWaiting() {
        var tracker = PermissionSettingsWindow()
        XCTAssertFalse(tracker.shouldTerminate(visible: nil, targeted: false, now: 1))
        XCTAssertFalse(tracker.shouldTerminate(visible: nil, targeted: false, now: 60))
        XCTAssertFalse(tracker.shouldTerminate(visible: false, targeted: false, now: 120))
        XCTAssertTrue(tracker.shouldTerminate(visible: nil, targeted: false, now: 121))
    }
}
