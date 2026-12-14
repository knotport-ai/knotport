import SwiftUI

private enum NetworkFilterTab: String, CaseIterable, Identifiable {
    case all
    case services
    case content

    var id: Self { self }

    var title: String {
        switch self {
        case .all: "All"
        case .services: NetworkPillar.service.pluralLabel
        case .content: NetworkPillar.content.pluralLabel
        }
    }

    var pillar: NetworkPillar? {
        switch self {
        case .all: nil
        case .services: .service
        case .content: .content
        }
    }
}

struct NetworkTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var colorScheme
    @State private var searchText = ""
    @State private var showPublishedOnly = false
    @State private var selectedTab: NetworkFilterTab = .all
    @Namespace private var tabUnderlineNamespace

    private var filteredResources: [NetworkResourceSummary] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return model.networkResources.filter { item in
            if showPublishedOnly && !item.isOwnedByCurrentUser { return false }
            if let pillar = selectedTab.pillar, item.pillar != pillar { return false }
            guard !query.isEmpty else { return true }
            return item.title.localizedCaseInsensitiveContains(query)
                || item.summary.localizedCaseInsensitiveContains(query)
                || item.siteBrandName.localizedCaseInsensitiveContains(query)
                || item.category.label.localizedCaseInsensitiveContains(query)
                || item.category.shortTag.localizedCaseInsensitiveContains(query)
                || item.compactHostLabel.localizedCaseInsensitiveContains(query)
                || item.publisherHandle.localizedCaseInsensitiveContains(query)
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if !model.isSignedIn {
                        DirectModeSignedOutBanner(
                            pairedMacName: model.pairedMacNode?.name,
                            transport: model.pairedMacNode?.transport
                        ) {
                            model.showingSignInSheet = true
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 4)
                        .padding(.bottom, 10)
                    }

                    searchBar
                        .padding(.horizontal, 16)
                        .padding(.top, model.isSignedIn ? 4 : 0)
                        .padding(.bottom, 8)

                    underlineFilterTabs

                    if filteredResources.isEmpty {
                        emptyStateView
                            .padding(.top, 56)
                            .padding(.horizontal, 24)
                    } else {
                        ForEach(Array(filteredResources.enumerated()), id: \.element.id) { index, resource in
                            NavigationLink(value: resource.id) {
                                NetworkSearchResultRow(resource: resource)
                            }
                            .buttonStyle(NetworkRowButtonStyle())

                            if index < filteredResources.count - 1 {
                                Rectangle()
                                    .fill(KnotportTheme.hairline.opacity(colorScheme == .dark ? 0.55 : 0.78))
                                    .frame(height: 0.5)
                                    .padding(.horizontal, 16)
                            }
                        }
                    }
                }
                .padding(.bottom, 96)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(KnotportTheme.canvas)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Network")
                }
                .knotportHiddenSharedBackground()

                ToolbarItem(placement: .topBarTrailing) {
                    KnotportGlassPillButton(
                        title: "Published",
                        isActive: showPublishedOnly
                    ) {
                        withAnimation(.spring(response: 0.26, dampingFraction: 0.9)) {
                            showPublishedOnly.toggle()
                        }
                    }
                }
                .knotportHiddenSharedBackground()
            }
            .navigationDestination(for: String.self) { resourceId in
                NetworkResourceDetailView(resourceId: resourceId)
            }
        }
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(.secondary)

            TextField("Search Knotport Network", text: $searchText)
                .font(.system(size: 13.5))
                .textFieldStyle(.plain)
                .submitLabel(.search)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled(true)
                .accessibilityLabel("Search Knotport Network")

            if !searchText.isEmpty {
                Button {
                    searchText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 14))
                        .foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 13)
        .frame(height: 36)
        .knotportGlassCapsule(interactive: false)
    }

    private var underlineFilterTabs: some View {
        VStack(spacing: 0) {
            HStack(spacing: 22) {
                ForEach(NetworkFilterTab.allCases) { tab in
                    let isSelected = selectedTab == tab
                    Button {
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.9)) {
                            selectedTab = tab
                        }
                    } label: {
                        VStack(spacing: 7) {
                            Text(tab.title)
                                .font(.system(size: 12.5, weight: isSelected ? .semibold : .medium))
                                .foregroundStyle(isSelected ? .primary : .secondary)

                            ZStack {
                                Color.clear.frame(height: 2)
                                if isSelected {
                                    Capsule()
                                        .fill(Color.primary)
                                        .frame(height: 2)
                                        .matchedGeometryEffect(id: "networkTabUnderline", in: tabUnderlineNamespace)
                                }
                            }
                        }
                        .padding(.top, 5)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .fixedSize(horizontal: true, vertical: false)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }

                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)

            Rectangle()
                .fill(KnotportTheme.hairline.opacity(colorScheme == .dark ? 0.6 : 0.85))
                .frame(height: 0.5)
        }
        .padding(.bottom, 2)
    }

    private var emptyStateView: some View {
        VStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 22, weight: .light))
                .foregroundStyle(.tertiary)
            Text("No matching results")
                .knotportFont(.rowTitle)
                .foregroundStyle(.primary)
            Text("Try a different search term or switch tabs.")
                .knotportFont(.rowSubtitle)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

/// Google Mobile Search SERP result row: compact circular site identity, link-blue title, 2-line snippet.
private struct NetworkSearchResultRow: View {
    let resource: NetworkResourceSummary

    @ScaledMetric(relativeTo: .caption2) private var siteNameSize: CGFloat = 11.5
    @ScaledMetric(relativeTo: .caption2) private var breadcrumbSize: CGFloat = 10.5
    @ScaledMetric(relativeTo: .callout) private var titleSize: CGFloat = 14.0
    @ScaledMetric(relativeTo: .footnote) private var snippetSize: CGFloat = 12.0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                NetworkSiteFavicon(
                    monogram: resource.siteMonogram,
                    category: resource.category,
                    size: 22
                )

                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Text(resource.siteBrandName)
                            .font(.system(size: min(siteNameSize, 16.5), weight: .medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        if resource.customDomainStatus == .verified {
                            Image(systemName: "checkmark.seal.fill")
                                .font(.system(size: 10))
                                .foregroundStyle(NetworkSearchPalette.verifiedBadge)
                                .accessibilityLabel("Verified domain")
                        }
                    }

                    HStack(spacing: 4) {
                        Text("\(resource.compactHostLabel) › \(resource.category.shortTag)")
                            .font(.system(size: min(breadcrumbSize, 15), weight: .regular))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.tail)

                        if resource.isRestrictedVisibility {
                            Image(systemName: "lock.fill")
                                .font(.system(size: 9, weight: .medium))
                                .foregroundStyle(.tertiary)
                                .accessibilityLabel(resource.visibilityLabel)
                        }
                    }
                }
                .layoutPriority(1)

                Spacer(minLength: 0)
            }

            Text(resource.title)
                .font(.system(size: min(titleSize, 20), weight: .semibold))
                .tracking(-0.15)
                .foregroundStyle(NetworkSearchPalette.resultLink)
                .lineLimit(1)
                .padding(.top, 5)

            Text(resource.summary)
                .font(.system(size: min(snippetSize, 17.5), weight: .regular))
                .foregroundStyle(.secondary)
                .lineSpacing(2)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .padding(.top, 2.5)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }
}

struct NetworkSiteFavicon: View {
    let monogram: String
    let category: NetworkCategory
    var size: CGFloat = 22

    var body: some View {
        Text(monogram)
            .font(.system(size: size * 0.46, weight: .bold, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(category.faviconColor, in: Circle())
    }
}

private struct NetworkRowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? KnotportTheme.subtleFill.opacity(0.7) : .clear)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

private enum NetworkSearchPalette {
    static let resultLink = KnotportTheme.adaptive(light: 0x1A56DB, dark: 0x60A5FA)
    static let verifiedBadge = KnotportTheme.adaptive(light: 0x0EA5E9, dark: 0x38BDF8)
}

extension NetworkCategory {
    var faviconColor: Color {
        switch self {
        case .storeCommerce: KnotportTheme.adaptive(light: 0xC27829, dark: 0xB46A1E)
        case .bookingAppointment: KnotportTheme.adaptive(light: 0x0F766E, dark: 0x0D8A7E)
        case .skillMCP: KnotportTheme.adaptive(light: 0x4F46E5, dark: 0x5B54E8)
        case .saasAPI: KnotportTheme.adaptive(light: 0x0369A1, dark: 0x0284C7)
        case .docsKnowledge: KnotportTheme.adaptive(light: 0x2563EB, dark: 0x3B82F6)
        case .pageSite: KnotportTheme.adaptive(light: 0x7C3AED, dark: 0x8B5CF6)
        case .filesMedia: KnotportTheme.adaptive(light: 0x475569, dark: 0x64748B)
        }
    }
}
