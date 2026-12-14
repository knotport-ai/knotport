import AVFoundation
import Foundation
import Observation
import Speech

struct VoiceRecordingResult: Equatable, Sendable {
    let audioURL: URL?
    let durationMs: Int
    let waveformSamples: [Double]
}

/// Zero-Config Dual-Mode Voice (Option V1) recorder with live waveform metering and
/// dual exits: `Aa` Transcribe (editable composer text) or `↑` Send voice bubble.
@MainActor
@Observable
final class VoiceMessageRecorder: NSObject, AVAudioRecorderDelegate {
    enum Phase: Equatable, Sendable {
        case idle
        case recording
        case transcribing
        case failed
    }

    nonisolated static let minimumDurationMs = 600
    nonisolated static let maximumDurationMs = 60_000
    nonisolated static let targetBarCount = 32

    private(set) var phase: Phase = .idle
    private(set) var durationMs = 0
    private(set) var waveformSamples: [Double] = []
    private(set) var errorMessage: String?

    private var recorder: AVAudioRecorder?
    private var recordingURL: URL?
    private var meterTimer: Timer?
    private var rawSamples: [Double] = []
    private var speechOperation: VoiceSpeechOperation?
    private let simulatedMode: Bool
    private let customTranscriber: ((URL?) async throws -> String)?

    init(
        simulatedMode: Bool = KnotportAppEnvironment.isPreviewDataEnabled,
        customTranscriber: ((URL?) async throws -> String)? = nil
    ) {
        self.simulatedMode = simulatedMode
        self.customTranscriber = customTranscriber
        super.init()
    }

    var isActive: Bool {
        phase == .recording || phase == .transcribing
    }

    var formattedDuration: String {
        let secs = max(0, durationMs / 1000)
        return String(format: "%d:%02d", secs / 60, secs % 60)
    }

    @discardableResult
    func startRecording() async -> Bool {
        guard phase == .idle || phase == .failed else { return false }
        errorMessage = nil
        rawSamples = []
        waveformSamples = Array(repeating: 0.14, count: Self.targetBarCount)
        durationMs = 0

        if simulatedMode {
            phase = .recording
            startMeterTimer(simulated: true)
            return true
        }

        let granted = await AVAudioApplication.requestRecordPermission()
        guard granted else {
            phase = .failed
            errorMessage = "Allow Knotport to use the microphone in Settings and try again."
            return false
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(
                .playAndRecord,
                mode: .spokenAudio,
                options: [.defaultToSpeaker, .allowBluetoothHFP]
            )
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("knotport-voice-\(UUID().uuidString.lowercased()).m4a")
            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 44_100,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 64_000,
                AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
            ]
            let avRecorder = try AVAudioRecorder(url: url, settings: settings)
            avRecorder.delegate = self
            avRecorder.isMeteringEnabled = true
            guard avRecorder.prepareToRecord(), avRecorder.record(forDuration: TimeInterval(Self.maximumDurationMs) / 1000) else {
                throw VoiceSpeechError.recognizerUnavailable
            }
            recorder = avRecorder
            recordingURL = url
            phase = .recording
            startMeterTimer(simulated: false)
            return true
        } catch {
            phase = .failed
            errorMessage = "Knotport could not start the voice recording."
            return false
        }
    }

    /// Exit 1 (`↑` Send voice): stops capture and returns a playable waveform voice attachment.
    func finishForVoiceMessage() -> VoiceMessageAttachment? {
        guard phase == .recording else { return nil }
        let result = stopCapture(removeFile: false)
        phase = .idle
        let safeDuration = max(Self.minimumDurationMs, result.durationMs)
        return VoiceMessageAttachment(
            id: "voice-\(UUID().uuidString.lowercased())",
            durationMs: safeDuration,
            waveformSamples: Self.downsample(result.waveformSamples, to: Self.targetBarCount),
            transcript: nil,
            isTranscribing: false,
            localFileURL: result.audioURL
        )
    }

    /// Exit 2 (`Aa` Transcribe): stops capture and transcribes on-device into editable text.
    func finishAndTranscribe() async -> String? {
        guard phase == .recording else { return nil }
        let result = stopCapture(removeFile: false)
        phase = .transcribing
        defer {
            if let url = result.audioURL {
                try? FileManager.default.removeItem(at: url)
            }
            if phase == .transcribing {
                phase = .idle
            }
        }

        do {
            let text = try await transcribeAudio(url: result.audioURL)
            phase = .idle
            return text
        } catch {
            phase = .failed
            errorMessage = error.localizedDescription
            return nil
        }
    }

    /// On-demand `Aa` transcription for an already-sent voice message bubble.
    func transcribeExistingVoiceMessage(_ attachment: VoiceMessageAttachment) async throws -> String {
        try await transcribeAudio(url: attachment.localFileURL)
    }

    func cancel() {
        speechOperation?.cancel()
        speechOperation = nil
        _ = stopCapture(removeFile: true)
        phase = .idle
        errorMessage = nil
    }

    private func transcribeAudio(url: URL?) async throws -> String {
        if let customTranscriber {
            return try await customTranscriber(url)
        }
        if simulatedMode || url == nil {
            try? await Task.sleep(for: .milliseconds(350))
            return "Let's ship the iOS foundation build and verify the release checklist."
        }
        guard let url else { throw VoiceSpeechError.noSpeech }
        let authStatus = await requestSpeechAuthorization()
        guard authStatus == .authorized else {
            throw VoiceSpeechError.permissionDenied
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale.current), recognizer.isAvailable else {
            throw VoiceSpeechError.recognizerUnavailable
        }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        let op = VoiceSpeechOperation()
        speechOperation = op
        defer { speechOperation = nil }
        return try await op.run(recognizer: recognizer, request: request)
    }

    private func requestSpeechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status)
            }
        }
    }

    private func startMeterTimer(simulated: Bool) {
        meterTimer?.invalidate()
        meterTimer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.phase == .recording else { return }
                self.durationMs = min(Self.maximumDurationMs, self.durationMs + 100)
                let sample: Double
                if simulated {
                    let phaseAngle = Double(self.rawSamples.count) * 0.55
                    sample = min(1.0, max(0.14, 0.48 + 0.36 * sin(phaseAngle) + 0.12 * cos(phaseAngle * 1.7)))
                } else {
                    self.recorder?.updateMeters()
                    let db = self.recorder?.averagePower(forChannel: 0) ?? -60
                    let linear = pow(10.0, Double(db) / 20.0)
                    sample = min(1.0, max(0.12, linear * 2.4))
                }
                self.rawSamples.append(sample)
                self.waveformSamples = Self.downsample(self.rawSamples, to: Self.targetBarCount)
            }
        }
    }

    private func stopCapture(removeFile: Bool) -> VoiceRecordingResult {
        meterTimer?.invalidate()
        meterTimer = nil
        recorder?.stop()
        let url = recordingURL
        recorder = nil
        recordingURL = nil
        if removeFile, let url {
            try? FileManager.default.removeItem(at: url)
        }
        if !simulatedMode {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        let samples = rawSamples.isEmpty ? waveformSamples : rawSamples
        return VoiceRecordingResult(
            audioURL: removeFile ? nil : url,
            durationMs: durationMs,
            waveformSamples: samples
        )
    }

    nonisolated static func downsample(_ samples: [Double], to count: Int = targetBarCount) -> [Double] {
        guard count > 0 else { return [] }
        guard !samples.isEmpty else { return Array(repeating: 0.16, count: count) }
        if samples.count <= count {
            let padCount = count - samples.count
            return Array(repeating: 0.14, count: padCount) + samples.map { min(1.0, max(0.12, $0)) }
        }
        let step = Double(samples.count) / Double(count)
        return (0..<count).map { idx in
            let start = Int(Double(idx) * step)
            let end = max(start + 1, min(samples.count, Int(Double(idx + 1) * step)))
            let slice = samples[start..<end]
            let peak = slice.max() ?? 0.16
            return min(1.0, max(0.12, peak))
        }
    }
}
