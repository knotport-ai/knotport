import AVFoundation

struct SilenceGuard {
    private var lastFrame: ContinuousClock.Instant?
    private var zeros = 0
    private(set) var hasSignal = false
    private(set) var peak: Float = 0
    private(set) var rms: Float = 0

    // A missing callback must also gate the microphone before the two tracks drift apart.
    mutating func expire(at now: ContinuousClock.Instant = .now) -> Bool {
        guard hasSignal, let lastFrame, now - lastFrame >= .milliseconds(200) else { return false }
        hasSignal = false
        return true
    }

    mutating func accept(_ samples: UnsafeBufferPointer<Float>) throws {
        lastFrame = .now
        var power: Float = 0
        peak = 0
        for x in samples {
            guard x.isFinite else { throw Failure("Invalid tap sample") }
            peak = max(peak, abs(x))
            power += x * x
        }
        rms = sqrt(power / Float(max(1, samples.count)))
        if peak > 0 && rms > 0 {
            hasSignal = true
            zeros = 0
        } else if hasSignal {
            zeros += samples.count
            if zeros >= 48000 { hasSignal = false }
        }
    }
}

// Resample continuously across callbacks and discard converter history on a route change.
final class Converter {
    let input: AVAudioFormat
    private let destination = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1)!
    private let converter: AVAudioConverter
    init(_ input: AVAudioFormat) throws {
        self.input = input
        guard input.commonFormat == .pcmFormatFloat32, input.channelCount > 0,
            input.sampleRate > 0, let converter = AVAudioConverter(from: input, to: destination)
        else { throw Failure("Unsupported PCM format") }
        self.converter = converter
    }
    func convert(_ pcm: AVAudioPCMBuffer) throws -> AVAudioPCMBuffer {
        guard pcm.format == input else { throw Failure("Device format changed") }
        let capacity = ceil(Double(pcm.frameLength) * 16000 / input.sampleRate) + 256
        guard let result = AVAudioPCMBuffer(pcmFormat: destination, frameCapacity: UInt32(capacity))
        else { throw Failure("Cannot allocate output") }
        var provided = false
        var error: NSError?
        let status = converter.convert(to: result, error: &error) { _, state in
            if provided {
                state.pointee = .noDataNow
                return nil
            }
            state.pointee = .haveData
            provided = true
            return pcm
        }
        if let error { throw error }
        guard status != .error else { throw Failure("Resampling failed") }
        return result
    }
}

// A single writer serializes both tracks. Bound queued buffers and abort on overrun.
final class Writer {
    private let queue = DispatchQueue(label: "audio.writer")
    private let slots = DispatchSemaphore(value: 32)
    private var silence = SilenceGuard()
    private var active = false
    private var fault: Error?

    private let recordAll: Bool

    private let output: FileHandle

    init(recordAll: Bool, output: FileHandle = .standardOutput) {
        self.output = output
        self.recordAll = recordAll
    }

    private func expire() throws {
        if !recordAll && silence.expire() { try packet(0) }
    }

    func packet(_ track: UInt32, _ bytes: Data = Data()) throws {
        var header = [track, UInt32(bytes.count)]
        var data = header.withUnsafeMutableBytes { Data($0) }
        data.append(bytes)
        try output.write(contentsOf: data)
    }

    func enqueue(_ buffer: AVAudioPCMBuffer, converter: Converter, track: UInt32) {
        guard slots.wait(timeout: .now()) == .success else {
            queue.async { self.fault = Failure("Audio overrun") }
            return
        }
        queue.async {
            defer { self.slots.signal() }
            guard self.active, self.fault == nil else { return }
            do {
                let pcm = try converter.convert(buffer)
                guard pcm.frameLength > 0, let data = pcm.floatChannelData else { return }
                let samples = UnsafeBufferPointer(start: data[0], count: Int(pcm.frameLength))
                try self.expire()
                if track == 1 {
                    let previous = self.silence.hasSignal
                    try self.silence.accept(samples)
                    if previous && !self.silence.hasSignal && !self.recordAll {
                        try self.packet(0)
                    }
                }
                // Only explicit room capture may release microphone audio without an app signal.
                guard self.recordAll || self.silence.hasSignal else { return }
                try self.packet(track, Data(buffer: samples))
            } catch { self.fault = error }
        }
    }
    func reset() throws {
        try queue.sync {
            silence = SilenceGuard()
            try packet(0)
        }
    }

    func checkHealth() throws {
        try queue.sync {
            if let fault { throw fault }
            try expire()
        }
    }
    func activate() { queue.sync { active = true } }
    func close() { queue.sync { active = false } }
}
