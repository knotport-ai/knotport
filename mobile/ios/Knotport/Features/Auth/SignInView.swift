import SwiftUI

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var password = ""
    @State private var isSubmitting = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    VStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(KnotportTheme.accent)
                            .frame(width: 56, height: 56)
                            .overlay {
                                Image(systemName: "point.3.connected.trianglepath.dotted")
                                    .font(.system(size: 24, weight: .semibold))
                                    .foregroundStyle(KnotportTheme.accentForeground)
                            }
                        Text("Knotport")
                            .knotportFont(.navTitle, weight: .bold)
                        Text(model.environment.channel == .dev
                             ? "Dev environment · \(model.environment.cloudBaseURL.absoluteString)"
                             : "Sign in to sync people and groups.")
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.top, 20)

                    Button {
                        Task {
                            isSubmitting = true
                            await model.signInWithBrowser()
                            isSubmitting = false
                            if model.isSignedIn { dismiss() }
                        }
                    } label: {
                        Text("Continue in browser")
                            .knotportFont(.rowTitle)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 11)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                    .disabled(isSubmitting)

                    VStack(alignment: .leading, spacing: 10) {
                        KnotportSectionHeader(title: "Email sign in")
                        TextField("Email address", text: $email)
                            .textInputAutocapitalization(.never)
                            .keyboardType(.emailAddress)
                            .autocorrectionDisabled()
                            .knotportFont(.messageBody)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                        SecureField("Password", text: $password)
                            .knotportFont(.messageBody)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                        Button {
                            Task {
                                isSubmitting = true
                                await model.signInWithPassword(email: email, password: password)
                                isSubmitting = false
                                if model.isSignedIn { dismiss() }
                            }
                        } label: {
                            Text(isSubmitting ? "Signing in..." : "Sign in")
                                .knotportFont(.rowTitle)
                                .foregroundStyle(KnotportTheme.accentForeground)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(KnotportTheme.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .disabled(isSubmitting || email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                        .accessibilityIdentifier("account-sign-in-submit")
                    }

                    if let error = model.authErrorMessage {
                        Text(error)
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(KnotportTheme.destructiveText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    #if DEV
                    Button {
                        model.loadPreviewDataset(signedOut: false)
                        dismiss()
                    } label: {
                        Text("Open signed-in preview")
                            .knotportFont(.glassPill)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                    }
                    .buttonStyle(.plain)
                    .knotportGlassCapsule()
                    #endif
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .background(KnotportTheme.canvas)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                        .knotportFont(.glassPill)
                }
            }
        }
    }
}
