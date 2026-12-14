import Foundation
import Testing
@testable import Knotport

@Suite("Privacy, Voice, Share, and Integration Seams")
struct ProfileAndVoiceTests {
    @Test("ProfilePrivacySanitizer drops .md filenames, paths, and overly long labels from My Card")
    func myCardPrivacyBoundary() {
        let raw: [ProfileCardTopic] = [
            ProfileCardTopic(id: "1", label: "Now", value: "Building Knotport for iPhone"),
            ProfileCardTopic(id: "2", label: "memory/notes.md", value: "Private journal"),
            ProfileCardTopic(id: "3", label: "Working on", value: "/example/home/.knotport/soul.md"),
            ProfileCardTopic(id: "4", label: "This label has way too many words inside", value: "Dropped"),
            ProfileCardTopic(id: "5", label: "Can help", value: "SwiftUI and distributed sync"),
        ]
        let sanitized = ProfilePrivacySanitizer.sanitizeTopics(raw)
        #expect(sanitized.map(\.id) == ["1", "5"])
    }

    @Test("Voice waveform downsampling normalizes bar counts and clamps levels")
    func voiceWaveformNormalization() {
        let bars = VoiceMessageRecorder.downsample([0.0, 0.5, 1.8, 0.2], to: 8)
        #expect(bars.count == 8)
        #expect(bars.allSatisfy { $0 >= 0.12 && $0 <= 1.0 })
    }

    @Test("Dual-mode voice recorder supports both Send voice and Aa Transcribe exits")
    @MainActor
    func voiceDualModeExits() async {
        let recorder = VoiceMessageRecorder(simulatedMode: true) { _ in
            "Ship the iOS release today"
        }
        let started = await recorder.startRecording()
        #expect(started)
        let transcript = await recorder.finishAndTranscribe()
        #expect(transcript == "Ship the iOS release today")
        #expect(recorder.phase == .idle)

        let startedAgain = await recorder.startRecording()
        #expect(startedAgain)
        let voiceAttachment = recorder.finishForVoiceMessage()
        #expect(voiceAttachment != nil)
        #expect(voiceAttachment?.waveformSamples.count == VoiceMessageRecorder.targetBarCount)
    }

    @Test("SharePayload accepts https links and plain text, rejects credentialed URLs")
    func sharePayloadValidation() {
        #expect(SharePayload.normalizedURL("https://knotport.com/@shu") != nil)
        #expect(SharePayload.normalizedURL("https://user:pass@knotport.com") == nil)
        #expect(SharePayload.normalizedText("  Hello Knotport  ") == .text("Hello Knotport"))
    }

    @Test("HostRPC and PrivateP2P bridges expose clean integration seams")
    func integrationSeams() async throws {
        let host = LiveHostRPCBridge(previewMode: true)
        await host.start()
        let node = await host.currentPairedNode()
        #expect(node?.transport == .lan)

        let p2p = LivePrivateP2PBridge(previewMode: true)
        await p2p.configure(accountId: "acct_alex_0001", accessToken: nil)
        #expect(await p2p.sessionState(for: "acct_peer") == .standard)
        let upgraded = try await p2p.enablePrivateMode(for: "acct_peer")
        #expect(upgraded.isPrivateActive)
        await p2p.disablePrivateMode(for: "acct_peer")
        #expect(await p2p.sessionState(for: "acct_peer") == .standard)
    }

    @Test("Tab 5 is named Settings and supports signed-out Direct Mac Mode over LAN / Tailscale")
    @MainActor
    func settingsTabAndSignedOutDirectMode() async throws {
        #expect(MainTab.allCases.map(\.rawValue) == ["Chats", "Bots", "Network", "Activity", "Settings"])
        #expect(MainTab.settings.rawValue == "Settings")
        #expect(MacNodeTransport.tailscale.pillTitle == "Mac · Tailscale")

        let bridge = LiveHostRPCBridge(previewMode: true)
        let model = AppModel(previewData: false, hostRPC: bridge)
        model.loadPreviewDataset(signedOut: true)

        #expect(!model.isSignedIn)
        #expect(model.isDirectModeWithoutAccount)
        #expect(!model.bots.isEmpty)
        #expect(!model.networkResources.isEmpty)

        // Direct Tailscale URL connection works with zero cloud login.
        let tailscaleNode = try await bridge.connectDirectHost(
            endpointInput: "ws://macbook-pro.tailnet.ts.net:6768",
            displayName: "Alex's Tailscale Mac",
            pairingCodeOrToken: "tok_direct_local"
        )
        #expect(tailscaleNode.transport == .tailscale)
        #expect(tailscaleNode.transport.pillTitle == "Mac · Tailscale")
        #expect(tailscaleNode.endpointDisplay == "macbook-pro.tailnet.ts.net:6768")
    }
}
