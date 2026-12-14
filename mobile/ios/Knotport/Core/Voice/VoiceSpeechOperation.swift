import Foundation
import Speech

/// Runs an Apple `SFSpeechRecognizer` URL transcription request with bounded timeout
/// and guaranteed single-resumption semantics (zero manual model download).
@MainActor
final class VoiceSpeechOperation {
    private var continuation: CheckedContinuation<String, Error>?
    private var recognition: SFSpeechRecognitionTask?
    private var timeout: Task<Void, Never>?

    func run(recognizer: SFSpeechRecognizer, request: SFSpeechURLRecognitionRequest) async throws -> String {
        try Task.checkCancellation()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                self.continuation = continuation
                recognition = recognizer.recognitionTask(with: request) { [weak self] result, error in
                    let text = result?.isFinal == true ? result?.bestTranscription.formattedString : nil
                    Task { @MainActor [weak self] in
                        if let error {
                            self?.finish(.failure(error))
                        } else if let text {
                            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                            self?.finish(trimmed.isEmpty ? .failure(VoiceSpeechError.noSpeech) : .success(trimmed))
                        }
                    }
                }
                timeout = Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .seconds(30)) } catch { return }
                    self?.finish(.failure(VoiceSpeechError.timedOut))
                }
            }
        } onCancel: {
            Task { @MainActor [weak self] in self?.cancel() }
        }
    }

    func cancel() {
        finish(.failure(CancellationError()))
    }

    private func finish(_ result: Result<String, Error>) {
        guard let continuation else { return }
        self.continuation = nil
        timeout?.cancel()
        timeout = nil
        recognition?.cancel()
        recognition = nil
        continuation.resume(with: result)
    }
}

enum VoiceSpeechError: LocalizedError, Equatable, Sendable {
    case noSpeech
    case timedOut
    case permissionDenied
    case recognizerUnavailable

    var errorDescription: String? {
        switch self {
        case .noSpeech:
            "No recognizable speech was found. Try again or send the voice recording."
        case .timedOut:
            "Transcription timed out. Retry or send the voice recording."
        case .permissionDenied:
            "Allow Speech Recognition in Settings to transcribe voice recordings."
        case .recognizerUnavailable:
            "Speech Recognition is unavailable for this language right now."
        }
    }
}
