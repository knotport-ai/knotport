import AppKit
@testable import KnotportComputerUseMacOSCore
import XCTest

final class PermissionWindowLayoutTests: XCTestCase {
    @MainActor
    func testPermissionCopyWrapsWithinCompactWindow() throws {
        for locale in ["en-US", "zh-CN"] {
            let copy = PermissionWindowCopy(localeIdentifier: locale)
            for appearance in [NSAppearance.Name.aqua, .darkAqua] {
                let header = PermissionWindowLayout.header(
                    icon: NSImageView(),
                    title: copy.enableTitle,
                    subtitle: copy.permissionSubtitle
                )
                header.appearance = NSAppearance(named: appearance)
                let size = PermissionWindowLayout.size
                let fitting = header.fittingSize
                header.setFrameSize(fitting)
                header.layoutSubtreeIfNeeded()

                XCTAssertLessThanOrEqual(size.width, 400)
                XCTAssertEqual(fitting.width + 2 * PermissionWindowLayout.sideInset, size.width, accuracy: 1)
                let rowsHeight = 2 * (PermissionWindowLayout.rowHeight + PermissionWindowLayout.stackSpacing)
                XCTAssertLessThanOrEqual(22 + fitting.height + rowsHeight + 20, size.height)

                let detail = try XCTUnwrap(header.arrangedSubviews.last as? NSTextField)
                XCTAssertEqual(detail.stringValue, copy.permissionSubtitle)
                XCTAssertGreaterThan(detail.frame.height, 20, "Expected multiple lines for \(locale)")
                // Auto Layout constrains the alignment rect, excluding the text field's edge insets.
                let textRect = detail.alignmentRect(forFrame: detail.frame)
                XCTAssertEqual(textRect.width, PermissionWindowLayout.subtitleWidth, accuracy: 1)
                XCTAssertGreaterThanOrEqual(detail.frame.minX, 0)
                XCTAssertLessThanOrEqual(detail.frame.maxX, fitting.width)
                XCTAssertGreaterThanOrEqual(detail.frame.height, detail.intrinsicContentSize.height - 1)
            }
        }
    }
}
