import SwiftUI
import WebKit

struct NetworkResourceDetailView: View {
    @Environment(AppModel.self) private var model
    let resourceId: String
    @State private var isVerifyingDomain = false

    private var resource: NetworkResourceSummary? {
        model.networkResources.first { $0.id == resourceId }
    }

    var body: some View {
        ScrollView {
            if let resource {
                VStack(alignment: .leading, spacing: 16) {
                    headerCard(resource)

                    if let html = resource.snapshotHTML {
                        snapshotPreviewSection(html: html, updatedLabel: resource.snapshotUpdatedLabel)
                    }

                    customDomainSection(resource)
                    analyticsSection(resource.analytics)
                }
                .padding(14)
            }
        }
        .background(KnotportTheme.groupedCanvas)
        .knotportInlineChrome()
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                KnotportInlinePrincipalTitle(
                    title: resource?.title ?? "Resource",
                    subtitle: resource?.compactHostLabel
                )
                .padding(.horizontal, 14)
                .padding(.vertical, 5.5)
                .knotportGlass(in: Capsule(), interactive: false)
            }
            .knotportHiddenSharedBackground()
        }
    }

    private func headerCard(_ resource: NetworkResourceSummary) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                NetworkSiteFavicon(
                    monogram: resource.siteMonogram,
                    category: resource.category,
                    size: 34
                )
                VStack(alignment: .leading, spacing: 1.5) {
                    Text(resource.title)
                        .knotportFont(.navTitle)
                    Text("\(resource.pillar.label) · \(resource.category.label) · \(resource.publisherHandle)")
                        .knotportFont(.timestamp)
                        .foregroundStyle(.secondary)
                }
                Spacer()
            }

            Text(resource.summary)
                .knotportFont(.rowSubtitle)
                .foregroundStyle(.secondary)

            HStack(spacing: 6) {
                ForEach(resource.deliveryInterfaces) { iface in
                    Text(iface.rawValue)
                        .knotportFont(.badge)
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(KnotportTheme.subtleFill, in: Capsule())
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(KnotportTheme.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func snapshotPreviewSection(html: String, updatedLabel: String?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                KnotportSectionHeader(title: "Hosted static snapshot")
                Spacer()
                if let updatedLabel {
                    Text(updatedLabel)
                        .knotportFont(.timestamp)
                        .foregroundStyle(.secondary)
                }
            }

            SandboxedSnapshotWebView(html: html)
                .frame(height: 190)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(KnotportTheme.hairline, lineWidth: 0.5)
                }
        }
    }

    private func customDomainSection(_ resource: NetworkResourceSummary) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            KnotportSectionHeader(title: "Custom domain verification")

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(resource.customDomain ?? "No custom domain configured")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text(resource.customDomainStatus.label)
                        .knotportFont(.badge)
                        .foregroundStyle(domainTint(resource.customDomainStatus))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2.5)
                        .background(domainTint(resource.customDomainStatus).opacity(0.12), in: Capsule())
                }

                if resource.customDomain != nil {
                    Text("CNAME target: \(resource.dnsTarget)")
                        .knotportFont(.monoCode)
                        .foregroundStyle(.secondary)

                    if resource.isOwnedByCurrentUser && resource.customDomainStatus != .verified {
                        Button {
                            Task {
                                isVerifyingDomain = true
                                await model.verifyCustomDomain(for: resource.id)
                                isVerifyingDomain = false
                            }
                        } label: {
                            Text(isVerifyingDomain ? "Verifying DNS..." : "Verify domain now")
                                .knotportFont(.glassPill)
                                .foregroundStyle(KnotportTheme.accentForeground)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(KnotportTheme.accent, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(isVerifyingDomain)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(KnotportTheme.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func analyticsSection(_ analytics: NetworkResourceAnalytics) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                KnotportSectionHeader(title: "Publisher access analytics")
                Spacer()
                Text(analytics.updatedLabel)
                    .knotportFont(.timestamp)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    metricTile(label: "Views", value: "\(analytics.totalViews)")
                    metricTile(label: "Invocations", value: "\(analytics.toolInvocations)")
                    metricTile(label: "Unique callers", value: "\(analytics.uniqueCallers)")
                }

                let maxVal = max(1, analytics.dailyCounts.max() ?? 1)
                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(Array(analytics.dailyCounts.enumerated()), id: \.offset) { _, value in
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(KnotportTheme.accent.opacity(0.75))
                            .frame(maxWidth: .infinity)
                            .frame(height: max(8, CGFloat(value) / CGFloat(maxVal) * 52))
                    }
                }
                .frame(height: 54, alignment: .bottom)
            }
            .padding(12)
            .background(KnotportTheme.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private func metricTile(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .knotportFont(.navTitle)
                .foregroundStyle(.primary)
            Text(label)
                .knotportFont(.timestamp)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func domainTint(_ status: NetworkCustomDomainStatus) -> Color {
        switch status {
        case .verified: KnotportTheme.statusActive
        case .pending: KnotportTheme.statusNeedsYou
        case .none: .secondary
        }
    }
}

/// Strict sandboxed `WKWebView` with JavaScript disabled for hosted static snapshots.
struct SandboxedSnapshotWebView: UIViewRepresentable {
    let html: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        webView.loadHTMLString(html, baseURL: nil)
    }
}
