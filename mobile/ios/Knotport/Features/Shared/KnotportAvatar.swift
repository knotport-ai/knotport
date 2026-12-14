import SwiftUI
import UIKit

enum KnotportAvatarEntityKind: String, Codable, Hashable, Sendable {
    case person
    case bot
    case system
}

struct KnotportAvatarDescriptor: Hashable, Sendable {
    let name: String
    let seed: String
    let kind: KnotportAvatarEntityKind
    var remoteURL: URL? = nil
}

/// 17% rounded-square avatar for people and Gaze-style seeded Bots (never circles).
struct KnotportAvatarView: View {
    let descriptor: KnotportAvatarDescriptor
    var size: CGFloat = 42
    var cornerRadius: CGFloat? = nil

    private var resolvedRadius: CGFloat {
        cornerRadius ?? (size * 0.17)
    }

    var body: some View {
        ZStack {
            if descriptor.kind == .bot {
                SeededGazeBotFace(seed: descriptor.seed, size: size)
            } else if descriptor.kind == .system {
                Rectangle()
                    .fill(KnotportTheme.subtleFill)
                Image(systemName: "sparkles")
                    .font(.system(size: size * 0.38, weight: .semibold))
                    .foregroundStyle(.secondary)
            } else {
                SeededGlassPersonTile(name: descriptor.name, seed: descriptor.seed, size: size)
            }

            if let remoteURL = descriptor.remoteURL,
               remoteURL.scheme == "https" || remoteURL.scheme == "http" {
                AsyncImage(url: remoteURL) { phase in
                    if case .success(let image) = phase {
                        image
                            .resizable()
                            .scaledToFill()
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: resolvedRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: resolvedRadius, style: .continuous)
                .stroke(KnotportTheme.hairline.opacity(0.6), lineWidth: 0.5)
        }
        .accessibilityHidden(true)
    }
}

/// Deterministic Gaze-inspired rounded-square face rendered natively for Bots without uploaded assets.
struct SeededGazeBotFace: View {
    let seed: String
    let size: CGFloat

    private var hash: UInt64 {
        var h: UInt64 = 14_695_981_039_346_656_037
        for byte in seed.utf8 {
            h ^= UInt64(byte)
            h &*= 1_099_511_628_211
        }
        return h
    }

    private var palette: (top: Color, bottom: Color, ink: Color) {
        let palettes: [(UInt32, UInt32, UInt32)] = [
            (0xE8EEF8, 0xCBD8F0, 0x1F2A44),
            (0xE6F4EC, 0xC6E5D4, 0x163A2B),
            (0xF6ECE6, 0xE9D3C5, 0x3D251A),
            (0xEFEAF8, 0xD8CDF0, 0x2D2246),
            (0xE7F3F5, 0xC8E3E8, 0x16363D),
            (0xF5F1E4, 0xE6DCBF, 0x3A311B),
        ]
        let choice = palettes[Int(hash % UInt64(palettes.count))]
        return (color(choice.0), color(choice.1), color(choice.2))
    }

    private func color(_ hex: UInt32) -> Color {
        Color(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    var body: some View {
        let colors = palette
        let eyeOffset = CGFloat(Int((hash >> 8) % 3) - 1) * (size * 0.04)
        let mouthVariant = Int((hash >> 16) % 3)

        ZStack {
            LinearGradient(
                colors: [colors.top, colors.bottom],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            VStack(spacing: size * 0.12) {
                HStack(spacing: size * 0.20) {
                    Capsule()
                        .fill(colors.ink)
                        .frame(width: max(2, size * 0.11), height: max(3, size * 0.16))
                    Capsule()
                        .fill(colors.ink)
                        .frame(width: max(2, size * 0.11), height: max(3, size * 0.16))
                }
                .offset(x: eyeOffset)

                Group {
                    if mouthVariant == 0 {
                        Capsule()
                            .fill(colors.ink.opacity(0.85))
                            .frame(width: size * 0.24, height: max(1.5, size * 0.06))
                    } else if mouthVariant == 1 {
                        Circle()
                            .stroke(colors.ink.opacity(0.85), lineWidth: max(1.2, size * 0.055))
                            .frame(width: size * 0.15, height: size * 0.15)
                    } else {
                        RoundedRectangle(cornerRadius: size * 0.06)
                            .fill(colors.ink.opacity(0.85))
                            .frame(width: size * 0.20, height: max(2, size * 0.08))
                    }
                }
                .offset(x: eyeOffset * 0.5)
            }
        }
    }
}

private struct SeededGlassPersonTile: View {
    let name: String
    let seed: String
    let size: CGFloat

    private var tint: Color {
        var h: UInt64 = 5381
        for byte in seed.utf8 {
            h = ((h << 5) &+ h) &+ UInt64(byte)
        }
        let swatches: [UInt32] = [0x3B5B8A, 0x2F6F5E, 0x7A4E3B, 0x5A4C82, 0x356874, 0x6A5A42]
        let hex = swatches[Int(h % UInt64(swatches.count))]
        return Color(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }

    private var monogram: String {
        let words = name.split(whereSeparator: \.isWhitespace)
        let letters = words.count > 1
            ? String(words.prefix(2).compactMap(\.first))
            : String((words.first ?? Substring()).prefix(2))
        let trimmed = letters.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "?" : trimmed.localizedUppercase
    }

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [tint.opacity(0.22), tint.opacity(0.38)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            Text(monogram)
                .font(.system(size: max(8, size * 0.34), weight: .semibold, design: .rounded))
                .foregroundStyle(tint)
        }
    }
}

/// 1-tile, 2x2, or 3x3 rounded-square group avatar mosaic.
struct BotGroupMosaic: View {
    let members: [KnotportAvatarDescriptor]
    var size: CGFloat = 42

    private var visibleMembers: [KnotportAvatarDescriptor] {
        Array(members.prefix(9))
    }

    private var columnsCount: Int {
        switch visibleMembers.count {
        case 0, 1: 1
        case 2...4: 2
        default: 3
        }
    }

    var body: some View {
        let outerRadius = size * 0.17
        let inset: CGFloat = 2
        let spacing: CGFloat = 1
        let innerSpan = max(8, size - inset * 2)
        let tileSide = (innerSpan - spacing * CGFloat(columnsCount - 1)) / CGFloat(columnsCount)

        ZStack {
            RoundedRectangle(cornerRadius: outerRadius, style: .continuous)
                .fill(KnotportTheme.subtleFill)

            if visibleMembers.isEmpty {
                Image(systemName: "person.2.fill")
                    .font(.system(size: size * 0.34, weight: .semibold))
                    .foregroundStyle(.secondary)
            } else if visibleMembers.count == 1 {
                KnotportAvatarView(descriptor: visibleMembers[0], size: size, cornerRadius: outerRadius)
            } else {
                let rows = stride(from: 0, to: visibleMembers.count, by: columnsCount).map { start in
                    Array(visibleMembers[start..<min(start + columnsCount, visibleMembers.count)])
                }
                VStack(spacing: spacing) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                        HStack(spacing: spacing) {
                            ForEach(Array(row.enumerated()), id: \.offset) { _, member in
                                KnotportAvatarView(
                                    descriptor: member,
                                    size: tileSide,
                                    cornerRadius: max(1.5, tileSide * 0.14)
                                )
                            }
                        }
                    }
                }
                .padding(inset)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: outerRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: outerRadius, style: .continuous)
                .stroke(KnotportTheme.hairline.opacity(0.6), lineWidth: 0.5)
        }
        .accessibilityHidden(true)
    }
}

/// Renders a crisp rounded-square user avatar badge suitable for iOS TabView items.
enum KnotportAvatarImageRenderer {
    static func tabBarAvatarImage(name: String, seed: String, size: CGFloat, scale: CGFloat) -> UIImage {
        let swatches: [UInt32] = [0x3B5B8A, 0x2F6F5E, 0x7A4E3B, 0x5A4C82, 0x356874, 0x6A5A42]
        var h: UInt64 = 5381
        for byte in seed.utf8 {
            h = ((h << 5) &+ h) &+ UInt64(byte)
        }
        let hex = swatches[Int(h % UInt64(swatches.count))]
        let baseColor = UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )

        let words = name.split(whereSeparator: \.isWhitespace)
        let letters = words.count > 1
            ? String(words.prefix(2).compactMap(\.first))
            : String((words.first ?? Substring()).prefix(2))
        let monogram = letters.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? "?"
            : letters.trimmingCharacters(in: .whitespacesAndNewlines).localizedUppercase

        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = false

        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
        let image = renderer.image { ctx in
            let rect = CGRect(origin: .zero, size: CGSize(width: size, height: size))
            let radius = size * 0.22
            let path = UIBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: radius)

            ctx.cgContext.saveGState()
            path.addClip()

            let topColor = baseColor.withAlphaComponent(0.24).cgColor
            let bottomColor = baseColor.withAlphaComponent(0.42).cgColor
            if let gradient = CGGradient(
                colorsSpace: CGColorSpaceCreateDeviceRGB(),
                colors: [topColor, bottomColor] as CFArray,
                locations: [0, 1]
            ) {
                ctx.cgContext.drawLinearGradient(
                    gradient,
                    start: CGPoint(x: 0, y: 0),
                    end: CGPoint(x: size, y: size),
                    options: []
                )
            }
            ctx.cgContext.restoreGState()

            baseColor.withAlphaComponent(0.55).setStroke()
            path.lineWidth = 0.75
            path.stroke()

            let font = UIFont.systemFont(ofSize: max(9, size * 0.38), weight: .bold)
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: baseColor,
            ]
            let attributed = NSAttributedString(string: monogram, attributes: attrs)
            let textSize = attributed.size()
            let textOrigin = CGPoint(
                x: (size - textSize.width) / 2,
                y: (size - textSize.height) / 2
            )
            attributed.draw(at: textOrigin)
        }
        return image.withRenderingMode(.alwaysOriginal)
    }
}
