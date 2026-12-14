import SwiftUI
import UIKit

enum KnotportAppearance: String, CaseIterable, Identifiable, Sendable {
    case system
    case light
    case dark

    static let storageKey = "knotport.appearance.v1"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    var systemImage: String {
        switch self {
        case .system: "circle.lefthalf.filled"
        case .light: "sun.max"
        case .dark: "moon"
        }
    }

    var preferredColorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

enum KnotportTheme {
    static let canvas = adaptive(light: 0xFFFFFF, dark: 0x121213)
    static let groupedCanvas = adaptive(light: 0xF6F6F7, dark: 0x0E0E10)
    static let cardSurface = adaptive(light: 0xFFFFFF, dark: 0x1A1A1D)
    static let subtleFill = adaptive(light: 0xF2F2F4, dark: 0x242428)
    static let hairline = adaptive(light: 0xE5E5EA, dark: 0x2C2C30)

    static let accent = adaptive(light: 0x18181B, dark: 0xF4F4F5)
    static let accentForeground = adaptive(light: 0xFFFFFF, dark: 0x18181B)

    static let ownBubble = adaptive(light: 0x1C1C1F, dark: 0x2C2D34)
    static let ownText = adaptive(light: 0xFAFAFA, dark: 0xF5F5F7)
    static let peerBubble = adaptive(light: 0xFFFFFF, dark: 0x1F2128)
    static let peerText = adaptive(light: 0x141416, dark: 0xF2F2F5)
    static let botBubble = adaptive(light: 0xFFFFFF, dark: 0x20222C)

    // Subtle atmospheric chat canvas tint so floating Liquid Glass chrome visibly refracts.
    static let chatCanvasTop = adaptive(light: 0xF5F2EB, dark: 0x0E1015)
    static let chatCanvasMid = adaptive(light: 0xECE8DF, dark: 0x141820)
    static let chatCanvasBottom = adaptive(light: 0xF3EFE8, dark: 0x0F1218)

    static var chatCanvasGradient: LinearGradient {
        LinearGradient(
            colors: [chatCanvasTop, chatCanvasMid, chatCanvasBottom],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    static let signalBlue = adaptive(light: 0x2563EB, dark: 0x60A5FA)
    static let agentMention = adaptive(light: 0x2563EB, dark: 0x60A5FA)
    static let personMention = adaptive(light: 0x16794F, dark: 0x52D19A)
    static let statusActive = adaptive(light: 0x15803D, dark: 0x4ADE80)
    static let statusNeedsYou = adaptive(light: 0xC2410C, dark: 0xFB923C)
    static let statusWaiting = adaptive(light: 0x64748B, dark: 0x94A3B8)
    static let destructiveText = adaptive(light: 0xBE123C, dark: 0xFDA4AF)
    static let privateBadge = adaptive(light: 0x0F766E, dark: 0x5EEAD4)

    static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(
            uiColor: UIColor { traits in
                uiColor(traits.userInterfaceStyle == .dark ? dark : light)
            }
        )
    }

    private static func uiColor(_ hex: UInt32) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

/// Centralized compact typography scale aligned to owner-settled mobile density.
enum KnotportTypography {
    enum Role: Sendable {
        case navTitle
        case glassPill
        case sectionHeader
        case rowTitle
        case rowSubtitle
        case compactSnippet
        case messageBody
        case timestamp
        case badge
        case monoCode
    }

    static func basePointSize(for role: Role) -> CGFloat {
        switch role {
        case .navTitle: 14.0
        case .glassPill: 12.0
        case .sectionHeader: 11.5
        case .rowTitle: 13.5
        case .rowSubtitle: 12.0
        case .compactSnippet: 11.5
        case .messageBody: 14.0
        case .timestamp: 10.5
        case .badge: 11.0
        case .monoCode: 12.0
        }
    }

    static func weight(for role: Role) -> Font.Weight {
        switch role {
        case .navTitle: .semibold
        case .glassPill: .medium
        case .sectionHeader: .medium
        case .rowTitle: .semibold
        case .rowSubtitle: .regular
        case .compactSnippet: .regular
        case .messageBody: .regular
        case .timestamp: .regular
        case .badge: .medium
        case .monoCode: .regular
        }
    }

    static func design(for role: Role) -> Font.Design {
        role == .monoCode ? .monospaced : .default
    }

    static func relativeTextStyle(for role: Role) -> Font.TextStyle {
        switch role {
        case .navTitle, .rowTitle, .messageBody: .callout
        case .glassPill, .rowSubtitle, .compactSnippet, .monoCode: .footnote
        case .sectionHeader, .badge, .timestamp: .caption2
        }
    }
}

private struct KnotportScaledFontModifier: ViewModifier {
    let role: KnotportTypography.Role
    let weightOverride: Font.Weight?
    @ScaledMetric private var scaledSize: CGFloat

    init(role: KnotportTypography.Role, weight: Font.Weight? = nil) {
        self.role = role
        self.weightOverride = weight
        _scaledSize = ScaledMetric(
            wrappedValue: KnotportTypography.basePointSize(for: role),
            relativeTo: KnotportTypography.relativeTextStyle(for: role)
        )
    }

    func body(content: Content) -> some View {
        content.font(
            .system(
                size: min(scaledSize, KnotportTypography.basePointSize(for: role) * 1.45),
                weight: weightOverride ?? KnotportTypography.weight(for: role),
                design: KnotportTypography.design(for: role)
            )
        )
    }
}

extension View {
    func knotportFont(_ role: KnotportTypography.Role, weight: Font.Weight? = nil) -> some View {
        modifier(KnotportScaledFontModifier(role: role, weight: weight))
    }
}
