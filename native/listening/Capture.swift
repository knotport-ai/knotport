import AVFoundation
import CoreAudio

final class Capture {
    let ids: [AudioObjectID]
    private var output: Route?
    let input: Microphone?
    let writer: Writer
    private var tap: AudioObjectID = 0
    private var device: AudioObjectID = 0
    private var io: AudioDeviceIOProcID?
    private var micIO: AudioDeviceIOProcID?
    private var tapRate = 0.0

    init(ids: [AudioObjectID], output: Route?, input: Microphone?, recordAll: Bool) {
        writer = Writer(recordAll: recordAll)
        self.ids = ids
        self.output = output
        self.input = input
    }

    func format() throws -> AVAudioFormat {
        var description = try property(tap, kAudioTapPropertyFormat, AudioStreamBasicDescription())
        guard let format = AVAudioFormat(streamDescription: &description),
            format.channelCount == 1
        else { throw Failure("Expected mono tap") }
        return format
    }
    private var hasActiveOutput: Bool {
        ids.contains { (try? property($0, kAudioProcessPropertyIsRunningOutput, UInt32(0))) == 1 }
    }

    func refreshOutput(_ route: Route?, source: Source) throws {
        let changed = tap == 0 ? hasActiveOutput : (try? format().sampleRate) != tapRate
        guard route != output || changed else { return }
        // Opening a headset-only microphone can itself change the output rate.
        // Replacing both devices here would immediately undo that route change.
        closeTap()
        output = route
        try writer.reset()
        try attachTap(source: source)
    }

    func start(source: Source) throws {
        try writer.packet(0)
        // Global capture has no process tree to validate. Do not let tap consent
        // or setup delay the independently authorized room microphone.
        if source.recordAll {
            writer.activate()
            try startMicrophone()
        }
        try attachTap(source: source)
    }

    private func attachTap(source: Source) throws {
        let waiting = !source.recordAll && ids.isEmpty
        do {
            try startTap(source: source, discard: waiting)
        } catch {
            closeTap()
            // Room capture can continue on its independent microphone. A consent-only
            // tap may be unsupported until an app registers its first audio process.
            if !source.recordAll {
                if error is AudioPermissionError || hasActiveOutput { throw error }
                return
            }
            if error is AudioPermissionError {
                FileHandle.standardError.write(Data("AudioPermissionError\n".utf8))
            }
        }
        // The consent-only tap never supplies PCM. Revalidate the process tree before attaching.
        if waiting { return }
        if !source.recordAll && input != nil && micIO == nil {
            try startMicrophone()
        }
    }

    private func startTap(source: Source, discard: Bool) throws {
        let description = try source.description(for: ids)
        // macOS handles consent when this user-initiated tap starts. A successful
        // setup alone does not mean the tap delivers audio.
        try check(AudioHardwareCreateProcessTap(description, &tap))
        let format = try format()
        tapRate = format.sampleRate
        let aggregate: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Listening Copilot",
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: description.uuid.uuidString,
                    kAudioSubTapDriftCompensationKey: true,
                ]
            ],
        ]
        try check(AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &device))
        try startIO(&io, on: device, format: format, track: 1, discard: discard)
    }

    private func startMicrophone() throws {
        guard let input, AVCaptureDevice.authorizationStatus(for: .audio) == .authorized
        else { throw Failure("Microphone permission required") }
        // Bind directly to the selected HAL device. Even initializing an engine's
        // default input node can switch a Bluetooth headset to hands-free mode.
        var description = try property(
            input.stream, kAudioStreamPropertyVirtualFormat, AudioStreamBasicDescription())
        guard let format = AVAudioFormat(streamDescription: &description)
        else { throw Failure("Unsupported microphone format") }
        try startIO(&micIO, on: input.route.device, format: format, track: 2, discard: false)
    }

    private func startIO(
        _ callback: inout AudioDeviceIOProcID?, on device: AudioObjectID, format: AVAudioFormat,
        track: UInt32, discard: Bool
    ) throws {
        let writer = self.writer
        let converter = try Converter(format)
        let bytes = format.streamDescription.pointee.mBytesPerFrame
        guard bytes > 0 else { throw Failure("Invalid PCM frame size") }
        let queue = DispatchQueue(label: "audio.capture.\(track)", qos: .userInteractive)
        try check(
            AudioDeviceCreateIOProcIDWithBlock(&callback, device, queue) { _, buffers, _, _, _ in
                guard !discard else { return }
                let list = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: buffers))
                guard let first = list.first, first.mDataByteSize % bytes == 0 else { return }
                let frames = first.mDataByteSize / bytes
                guard frames > 0, let copy = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)
                else { return }
                copy.frameLength = frames
                let destination = UnsafeMutableAudioBufferListPointer(copy.mutableAudioBufferList)
                guard list.count >= destination.count else { return }
                for index in destination.indices {
                    let from = list[index]
                    let to = destination[index]
                    guard from.mNumberChannels == to.mNumberChannels,
                        from.mDataByteSize == to.mDataByteSize, let src = from.mData, let dst = to.mData
                    else { return }
                    memcpy(dst, src, Int(to.mDataByteSize))
                }
                writer.enqueue(copy, converter: converter, track: track)
            })
        guard let callback else { throw Failure("No audio callback") }
        try check(AudioDeviceStart(device, callback))
    }

    func close() {
        writer.close()
        if let input, let micIO {
            AudioDeviceStop(input.route.device, micIO)
            AudioDeviceDestroyIOProcID(input.route.device, micIO)
            self.micIO = nil
        }
        closeTap()
    }
    private func closeTap() {
        if let io {
            AudioDeviceStop(device, io)
            AudioDeviceDestroyIOProcID(device, io)
            self.io = nil
        }
        if device != 0 {
            AudioHardwareDestroyAggregateDevice(device)
            device = 0
        }
        if tap != 0 {
            AudioHardwareDestroyProcessTap(tap)
            tap = 0
        }
    }
    deinit { close() }
}
