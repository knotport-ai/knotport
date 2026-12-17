import AppKit

@MainActor
public enum PermissionWindowLayout {
    public static let size = NSSize(width: 390, height: 332)
    public static let sideInset: CGFloat = 18
    public static let rowHeight: CGFloat = 62
    public static let stackSpacing: CGFloat = 10
    static let headerWidth = size.width - 2 * sideInset
    static let subtitleWidth = headerWidth - 10

    public static func header(icon: NSImageView, title: String, subtitle: String) -> NSStackView {
        let heading = NSTextField(labelWithString: title)
        heading.font = .systemFont(ofSize: 22, weight: .bold)
        heading.alignment = .center
        heading.textColor = .labelColor

        // The window's initial frame alone does not bound a label's single-line fitting width.
        let detail = NSTextField(wrappingLabelWithString: subtitle)
        detail.font = .systemFont(ofSize: 12)
        detail.alignment = .center
        detail.textColor = .secondaryLabelColor
        detail.preferredMaxLayoutWidth = subtitleWidth
        detail.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        detail.setContentCompressionResistancePriority(.required, for: .vertical)

        let header = NSStackView(views: [icon, heading, detail])
        header.orientation = .vertical
        header.alignment = .centerX
        header.spacing = 6
        header.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 58),
            icon.heightAnchor.constraint(equalToConstant: 58),
            header.widthAnchor.constraint(equalToConstant: headerWidth),
            detail.widthAnchor.constraint(equalToConstant: subtitleWidth)
        ])
        return header
    }
}
