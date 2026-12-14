import SwiftUI
import UIKit

struct KnotportGlassCircleModifier: ViewModifier {
    let interactive: Bool

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(interactive ? .regular.interactive() : .regular, in: .circle)
        } else {
            content
                .background(.regularMaterial, in: Circle())
                .overlay {
                    Circle().stroke(KnotportTheme.hairline.opacity(0.65), lineWidth: 0.5)
                }
        }
    }
}

struct KnotportGlassCapsuleModifier: ViewModifier {
    let interactive: Bool

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(interactive ? .regular.interactive() : .regular, in: .capsule)
        } else {
            content
                .background(.regularMaterial, in: Capsule())
                .overlay {
                    Capsule().stroke(KnotportTheme.hairline.opacity(0.65), lineWidth: 0.5)
                }
        }
    }
}

struct KnotportGlassComposerModifier: ViewModifier {
    let cornerRadius: CGFloat

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: .rect(cornerRadius: cornerRadius))
        } else {
            content
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .stroke(KnotportTheme.hairline.opacity(0.7), lineWidth: 0.5)
                }
        }
    }
}

extension View {
    /// Enforces inline navigation chrome (never iOS Large Titles).
    func knotportInlineChrome() -> some View {
        self
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
    }

    func knotportGlassCircle(interactive: Bool = true) -> some View {
        modifier(KnotportGlassCircleModifier(interactive: interactive))
    }

    func knotportGlassCapsule(interactive: Bool = true) -> some View {
        modifier(KnotportGlassCapsuleModifier(interactive: interactive))
    }

    func knotportGlass(in shape: Capsule, interactive: Bool = true) -> some View {
        modifier(KnotportGlassCapsuleModifier(interactive: interactive))
    }

    func knotportGlassComposer(cornerRadius: CGFloat = 20) -> some View {
        modifier(KnotportGlassComposerModifier(cornerRadius: cornerRadius))
    }
}

extension ToolbarContent {
    @ToolbarContentBuilder
    func knotportHiddenSharedBackground() -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            self.sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}

struct KnotportSectionHeader: View {
    let title: String

    var body: some View {
        Text(title)
            .knotportFont(.sectionHeader)
            .foregroundStyle(.secondary)
            .textCase(nil)
    }
}

struct KnotportInlinePrincipalTitle: View {
    let title: String
    var subtitle: String? = nil
    var showsPrivateLock: Bool = false
    var subtitleSystemImage: String? = nil
    var subtitleTint: Color? = nil

    var body: some View {
        VStack(spacing: 0.5) {
            HStack(spacing: 4) {
                Text(title)
                    .knotportFont(.navTitle)
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                if showsPrivateLock && subtitle == nil {
                    Image(systemName: "lock.fill")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(KnotportTheme.privateBadge)
                }
            }
            if let subtitle, !subtitle.isEmpty {
                HStack(spacing: 3) {
                    if let subtitleSystemImage {
                        Image(systemName: subtitleSystemImage)
                            .font(.system(size: 8.5, weight: .semibold))
                            .foregroundStyle(subtitleTint ?? .secondary)
                    } else if showsPrivateLock {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 8.5, weight: .semibold))
                            .foregroundStyle(KnotportTheme.privateBadge)
                    }
                    Text(subtitle)
                        .knotportFont(.timestamp)
                        .foregroundStyle(subtitleTint ?? .secondary)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// Delicate Telegram iOS 26/27 style 3-piece floating Liquid Glass header:
/// `38×38` back circle · `~38–40pt` floating title capsule · `38×38` trailing avatar/action circle.
struct KnotportFloatingDetailHeader<Trailing: View>: View {
    let title: String
    var subtitle: String? = nil
    var showsPrivateLock: Bool = false
    var subtitleSystemImage: String? = nil
    var subtitleTint: Color? = nil
    let onBack: () -> Void
    let onTapTitle: () -> Void
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(spacing: 8) {
            Button(action: onBack) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 15.5, weight: .medium))
                    .foregroundStyle(.primary)
                    .frame(width: 38, height: 38)
            }
            .buttonStyle(.plain)
            .knotportGlassCircle(interactive: true)
            .accessibilityLabel("Back")

            Spacer(minLength: 4)

            Button(action: onTapTitle) {
                KnotportInlinePrincipalTitle(
                    title: title,
                    subtitle: subtitle,
                    showsPrivateLock: showsPrivateLock,
                    subtitleSystemImage: subtitleSystemImage,
                    subtitleTint: subtitleTint
                )
                .padding(.horizontal, 14)
                .padding(.vertical, 5.5)
                .frame(minHeight: 38)
            }
            .buttonStyle(.plain)
            .knotportGlass(in: Capsule(), interactive: true)
            .accessibilityLabel("\(title) details")

            Spacer(minLength: 4)

            trailing()
        }
        .padding(.horizontal, 12)
        .padding(.top, 4)
        .padding(.bottom, 4)
    }
}

/// Keeps the standard iOS interactive swipe-back gesture active when using a custom floating Liquid Glass header.
struct InteractivePopGestureEnabler: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Controller {
        Controller()
    }

    func updateUIViewController(_ uiViewController: Controller, context: Context) {}

    final class Controller: UIViewController {
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            navigationController?.interactivePopGestureRecognizer?.isEnabled = true
            navigationController?.interactivePopGestureRecognizer?.delegate = nil
        }
    }
}

/// Non-blocking inline banner shown in Chats and Network when using Direct Mac Mode without a cloud account.
struct DirectModeSignedOutBanner: View {
    let pairedMacName: String?
    let transport: MacNodeTransport?
    var showsNetwork = true
    let onSignIn: () -> Void

    private var summaryText: String {
        let features = showsNetwork ? "People, Groups & Network" : "people and groups"
        if let pairedMacName, let transport, transport != .offline {
            return "Connected directly to \(pairedMacName) (\(transport.rawValue), no account). Sign in to sync \(features)."
        }
        return "Connected directly to Mac (no account). Sign in to sync \(features)."
    }

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "laptopcomputer")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(KnotportTheme.statusActive)
                .frame(width: 26, height: 26)
                .background(KnotportTheme.statusActive.opacity(0.12), in: RoundedRectangle(cornerRadius: 7, style: .continuous))

            Text(summaryText)
                .knotportFont(.compactSnippet)
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 4)

            Button(action: onSignIn) {
                Text("Sign in")
                    .knotportFont(.glassPill, weight: .semibold)
                    .foregroundStyle(KnotportTheme.accentForeground)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(KnotportTheme.accent, in: Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .background(KnotportTheme.subtleFill.opacity(0.85), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .stroke(KnotportTheme.hairline.opacity(0.8), lineWidth: 0.5)
        }
    }
}

struct KnotportGlassPillButton: View {
    let title: String
    var systemImage: String? = nil
    var tint: Color? = nil
    var isActive: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let systemImage {
                    Image(systemName: systemImage)
                        .font(.system(size: 11, weight: .medium))
                }
                Text(title)
                    .knotportFont(.glassPill)
                    .lineLimit(1)
            }
            .fixedSize(horizontal: true, vertical: false)
            .foregroundStyle(isActive ? KnotportTheme.accentForeground : (tint ?? .primary))
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background {
                if isActive {
                    Capsule().fill(KnotportTheme.accent)
                }
            }
        }
        .buttonStyle(.plain)
        .modifier(ConditionalGlassCapsule(applyGlass: !isActive))
    }
}

private struct ConditionalGlassCapsule: ViewModifier {
    let applyGlass: Bool

    func body(content: Content) -> some View {
        if applyGlass {
            content.knotportGlassCapsule(interactive: true)
        } else {
            content
        }
    }
}
