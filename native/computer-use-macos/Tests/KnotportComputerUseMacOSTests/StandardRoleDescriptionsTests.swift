import Foundation
@testable import KnotportComputerUseMacOSCore
import XCTest

final class StandardRoleDescriptionsTests: XCTestCase {
    private let system = StandardRoleDescriptions.system()

    func testLocalizedStandardSubroleReadsInEnglish() throws {
        let localized = try systemPortugueseDescription("AXWindow:AXStandardWindow")
        XCTAssertEqual(system.english(role: "AXWindow", description: localized), "standard window")
    }

    func testEnglishSubroleDescriptionStaysTheSame() {
        XCTAssertEqual(system.english(role: "AXButton", description: "close button"), "close button")
    }

    func testAppWordingIsNotStandard() {
        XCTAssertNil(system.english(role: "AXButton", description: "Send message"))
    }

    func testDescriptionSharedBySubrolesOfOneRoleIsKeptUnlessTheRoleOwnsIt() {
        let descriptions = StandardRoleDescriptions(tables: [
            "en": ["AXLink": "link", "AXLink:AXTextLink": "hyperlink", "AXList:A": "first", "AXList:B": "second"],
            "fixture": ["AXLink": "link", "AXLink:AXTextLink": "link", "AXList:A": "shared label", "AXList:B": "shared label"],
        ])
        XCTAssertEqual(descriptions.english(role: "AXLink", description: "link"), "link")
        XCTAssertNil(descriptions.english(role: "AXList", description: "shared label"))
    }

    func testLocalizedStaticTextInlinesItsValue() throws {
        let localized = try systemPortugueseDescription("AXStaticText")
        let roleDescription = try XCTUnwrap(system.english(role: "AXStaticText", description: localized))
        let node = SnapshotRenderNode(role: "AXStaticText", roleDescription: roleDescription, value: "0")
        XCTAssertEqual(SnapshotRenderHeuristics.line(index: 3, node: node), "3 text 0")
    }

    private func systemPortugueseDescription(_ key: String) throws -> String {
        let path = "/System/Library/Frameworks/ApplicationServices.framework/Frameworks/HIServices.framework"
        let bundle = try XCTUnwrap(Bundle(path: path))
        if let url = bundle.url(forResource: "RoleDescriptions", withExtension: "loctable") {
            let tables = try XCTUnwrap(try propertyList(at: url) as? [String: Any])
            let locale = try XCTUnwrap(tables.keys.sorted().first(where: isPortuguese))
            let table = try XCTUnwrap(tables[locale] as? [String: String])
            return try XCTUnwrap(table[key])
        }

        let locale = try XCTUnwrap(bundle.localizations.sorted().first(where: isPortuguese))
        let url = try XCTUnwrap(bundle.url(
            forResource: "RoleDescriptions", withExtension: "strings", subdirectory: nil, localization: locale
        ))
        let table = try XCTUnwrap(try propertyList(at: url) as? [String: String])
        return try XCTUnwrap(table[key])
    }

    private func isPortuguese(_ locale: String) -> Bool {
        locale.lowercased().split(whereSeparator: { $0 == "_" || $0 == "-" }).first == "pt"
    }

    private func propertyList(at url: URL) throws -> Any {
        try PropertyListSerialization.propertyList(from: Data(contentsOf: url), options: [], format: nil)
    }
}
