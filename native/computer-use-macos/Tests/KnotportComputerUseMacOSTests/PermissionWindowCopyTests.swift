@testable import KnotportComputerUseMacOSCore
import XCTest

final class PermissionWindowCopyTests: XCTestCase {
    func testSetupExplainsWhatBothPermissionsEnable() {
        let copy = PermissionWindowCopy(localeIdentifier: "en-US")
        XCTAssertEqual(copy.screenshotsTitle, "Screen Recording")
        for phrase in ["Accessibility", "Screen Recording", "Computer Use (CUA)", "inspect and operate local apps on your behalf"] {
            XCTAssertTrue(copy.permissionSubtitle.contains(phrase))
        }
        XCTAssertTrue(PermissionWindowCopy(localeIdentifier: "zh-CN").permissionSubtitle.contains("CUA"))
    }
}
