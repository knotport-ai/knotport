import AVFoundation
import AppKit
import CoreAudio

private var stopping = false
func run(_ source: Source, mic: Bool) throws {
    var capture: Capture?
    defer { capture?.close() }
    let owner = getppid()
    while !stopping && getppid() == owner && owner > 1 {
        try autoreleasepool {
            if mic && AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
                throw Failure("Microphone permission required")
            }
            let ids = try source.processes()
            let output = source.recordAll ? try? Route.output() : try Route.output()
            let input = mic ? try Microphone.current(output: output) : nil
            if let current = capture, current.ids != ids || current.input != input {
                current.close()
                capture = nil
            }
            if let current = capture {
                try current.writer.checkHealth()
                try current.refreshOutput(output, source: source)
            } else {
                let next = Capture(ids: ids, output: output, input: input, recordAll: source.recordAll)
                do {
                    try next.start(source: source)
                } catch {
                    // An audio process can disappear between enumeration and attachment.
                    guard try source.processes() != ids else { throw error }
                    return
                }
                guard try source.processes() == ids else {
                    next.close()
                    return
                }
                if !source.recordAll { next.writer.activate() }
                capture = next
            }
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.25))
    }
}

func selfTest() throws {
    precondition(parent(getpid()) == getppid())
    let tree: [pid_t: pid_t] = [11: 10, 12: 11, 21: 20, 33: 33]
    precondition(belongs(12, to: 10) { tree[$0] })
    precondition(!belongs(21, to: 10) { tree[$0] })
    precondition(!belongs(33, to: 10) { tree[$0] })
    let headphones = Route(device: 1, transport: kAudioDeviceTransportTypeBluetooth, rate: 48000)
    func mic(_ device: AudioObjectID, _ transport: UInt32) -> Microphone {
        Microphone(route: Route(device: device, transport: transport, rate: 48000), stream: device + 10)
    }
    let builtIn = mic(2, kAudioDeviceTransportTypeBuiltIn)
    let usb = mic(3, kAudioDeviceTransportTypeUSB)
    let tap = mic(4, kAudioDeviceTransportTypeAggregate)
    for transport in [kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE] {
        let headset = mic(5, transport)
        precondition(
            Microphone.select(defaultInput: headset, output: headphones) { [usb, builtIn] } == builtIn)
        precondition(Microphone.select(defaultInput: headset, output: nil) { [tap, usb] } == usb)
        precondition(
            Microphone.select(defaultInput: headset, output: headphones) { [tap, headset] } == headset)
    }
    precondition(Microphone.select(defaultInput: usb, output: headphones) { [builtIn] } == usb)
    print("Bluetooth playback, built-in and USB microphone selection and headset fallback passed")
    var guardrail = SilenceGuard()
    let zeros = [Float](repeating: 0, count: 16000)
    let start = ContinuousClock.now
    precondition(!guardrail.expire(at: start + .seconds(60)))
    for _ in 0..<60 { try zeros.withUnsafeBufferPointer { try guardrail.accept($0) } }
    precondition(!guardrail.hasSignal)
    try [Float(0.5)].withUnsafeBufferPointer { try guardrail.accept($0) }
    precondition(guardrail.hasSignal)
    for _ in 0..<3 { try zeros.withUnsafeBufferPointer { try guardrail.accept($0) } }
    precondition(!guardrail.hasSignal)
    try [Float(0.5)].withUnsafeBufferPointer { try guardrail.accept($0) }
    precondition(guardrail.expire(at: .now + .seconds(1)))
    let global = try Source.recordAll.description(for: [])
    precondition(global.isExclusive)
    let scoped = CATapDescription(monoMixdownOfProcesses: [])
    precondition(!scoped.isExclusive)
    // Exercise the real writer without opening a microphone or starting a tap.
    let mono = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
    let speech = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: 512)!
    speech.frameLength = 512
    speech.floatChannelData![0].update(repeating: 0.25, count: 512)
    for room in [false, true] {
        let pipe = Pipe()
        let writer = Writer(recordAll: room, output: pipe.fileHandleForWriting)
        let converter = try Converter(mono)
        writer.activate()
        writer.enqueue(speech, converter: converter, track: 2)
        try writer.checkHealth()
        if !room {
            // After replacing an output tap, the microphone must wait for fresh app audio.
            writer.enqueue(speech, converter: converter, track: 1)
            try writer.reset()
            writer.enqueue(speech, converter: converter, track: 2)
            try writer.checkHealth()
        }
        writer.close()
        try pipe.fileHandleForWriting.close()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let packetBytes = 8 + 512 * 4
        if room {
            precondition(data.count == packetBytes && data.first == 2)
        } else {
            precondition(data.count == packetBytes + 8 && data.first == 1)
            precondition(data.suffix(8).allSatisfy { $0 == 0 })
        }
    }
    print("App microphone gating and independent Record all microphone passed")
    for rate in [48000.0, 16000, 44100, 48000] {
        let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!
        let converter = try Converter(format)
        let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(rate / 100))!
        pcm.frameLength = pcm.frameCapacity
        var length = 0
        for _ in 0..<100 {
            for i in 0..<Int(pcm.frameLength) {
                pcm.floatChannelData![0][i] = Float(sin(2 * .pi * 500 * Double(i) / rate))
            }
            let out = try converter.convert(pcm)
            length += Int(out.frameLength)
            try guardrail.accept(
                UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
        }
        precondition(abs(length - 16000) < 128 && guardrail.rms > 0.6)
        print("Input \(rate) Hz, output \(length) samples")
    }
    print("Tree filtering, missing frames, silence guard and resampling passed")
}

do {
    let args = Array(CommandLine.arguments.dropFirst())
    if args == ["sources"] {
        // Enumerating foreground apps never opens Core Audio or touches a microphone.
        let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
        let choices = apps.compactMap { app -> [String: String]? in
            guard let id = app.bundleIdentifier, let name = app.localizedName,
                NSRunningApplication.runningApplications(withBundleIdentifier: id).count == 1
            else { return nil }
            return ["bundle": id, "name": name]
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: choices))
    } else if args == ["selftest"] {
        try selfTest()
    } else {
        let source: Source
        if args == ["--record-all"] {
            source = .recordAll
        } else if args.count >= 2, args[0] == "--bundle",
            args.count == 2 || (args.count == 3 && args[2] == "--mic")
        {
            source = .app(try Target(args[1]))
        } else {
            throw Failure("Expected --bundle ID [--mic] or --record-all")
        }
        signal(SIGINT, SIG_IGN)
        signal(SIGTERM, SIG_IGN)
        let signals = [SIGTERM, SIGINT].map { code in
            let source = DispatchSource.makeSignalSource(signal: code, queue: .main)
            source.setEventHandler { stopping = true }
            source.resume()
            return source
        }
        try withExtendedLifetime(signals) { try run(source, mic: source.recordAll || args.count == 3) }
    }
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
