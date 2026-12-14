import SwiftUI

struct ShareExtensionView: View {
    let context: NSExtensionContext
    @State private var payload: SharePayload?
    @State private var note = ""
    @State private var errorMessage: String?
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                if isLoading {
                    ProgressView("Preparing item...")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if let errorMessage {
                    ContentUnavailableView(
                        "Cannot share item",
                        systemImage: "exclamationmark.triangle",
                        description: Text(errorMessage)
                    )
                } else if let payload {
                    Text("Shared content")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    Text(payload.messageBody)
                        .font(.system(size: 13.5))
                        .lineLimit(4)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))

                    TextField("Add a note", text: $note, axis: .vertical)
                        .font(.system(size: 14))
                        .lineLimit(1...4)
                        .padding(10)
                        .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))

                    Spacer()
                }
            }
            .padding(16)
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") {
                        context.cancelRequest(withError: SharePayloadError.unsupported)
                    }
                    .font(.system(size: 13, weight: .medium))
                }
                ToolbarItem(placement: .principal) {
                    Text("Share to Knotport")
                        .font(.system(size: 14, weight: .semibold))
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        context.completeRequest(returningItems: nil)
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .disabled(payload == nil)
                }
            }
        }
        .task {
            do {
                payload = try await SharePayloadLoader.load(from: context)
            } catch {
                errorMessage = error.localizedDescription
            }
            isLoading = false
        }
    }
}
