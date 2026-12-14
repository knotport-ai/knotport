import AVFoundation
import Foundation
import Observation

@MainActor
@Observable
final class VoiceMessagePlayer: NSObject, AVAudioPlayerDelegate {
    private(set) var activeMessageId: String?
    private(set) var progress: Double = 0
    private(set) var isPlaying = false

    private var player: AVAudioPlayer?
    private var timer: Timer?
    private var simulatedElapsedMs = 0
    private var simulatedDurationMs = 0

    func togglePlayback(for messageId: String, attachment: VoiceMessageAttachment) {
        if activeMessageId == messageId, isPlaying {
            stop()
            return
        }
        stop()
        activeMessageId = messageId
        progress = 0

        if let url = attachment.localFileURL,
           FileManager.default.fileExists(atPath: url.path),
           let audioPlayer = try? AVAudioPlayer(contentsOf: url) {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
            try? AVAudioSession.sharedInstance().setActive(true)
            audioPlayer.delegate = self
            audioPlayer.play()
            player = audioPlayer
            isPlaying = true
            startRealTimer()
            return
        }

        // Offline preview playback animation when no local audio file exists.
        simulatedElapsedMs = 0
        simulatedDurationMs = max(1_000, attachment.durationMs)
        isPlaying = true
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.isPlaying else { return }
                self.simulatedElapsedMs += 100
                self.progress = min(1.0, Double(self.simulatedElapsedMs) / Double(self.simulatedDurationMs))
                if self.simulatedElapsedMs >= self.simulatedDurationMs {
                    self.stop()
                }
            }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        player?.stop()
        player = nil
        isPlaying = false
        progress = 0
        activeMessageId = nil
    }

    private func startRealTimer() {
        timer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, let player = self.player, player.duration > 0 else { return }
                self.progress = min(1.0, player.currentTime / player.duration)
            }
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            self?.stop()
        }
    }
}
