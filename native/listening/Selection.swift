import AppKit
import CoreAudio

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

struct AudioPermissionError: Error {}

func check(_ status: OSStatus) throws {
    if status == kAudioDevicePermissionsError { throw AudioPermissionError() }
    if status != noErr { throw Failure("Core Audio error \(status)") }
}

let hardware = AudioObjectID(kAudioObjectSystemObject)
func address(_ key: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
        mSelector: key, mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
}

func property<T: BitwiseCopyable>(
    _ id: AudioObjectID, _ key: AudioObjectPropertySelector,
    _ initial: T
) throws -> T {
    var value = initial
    var size = UInt32(MemoryLayout<T>.size)
    var key = address(key)
    try check(AudioObjectGetPropertyData(id, &key, 0, nil, &size, &value))
    guard size == MemoryLayout<T>.size else { throw Failure("Invalid property size") }
    return value
}

func objects(
    _ id: AudioObjectID, _ selector: AudioObjectPropertySelector,
    scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) throws -> [AudioObjectID] {
    var key = address(selector)
    key.mScope = scope
    var bytes: UInt32 = 0
    try check(AudioObjectGetPropertyDataSize(id, &key, 0, nil, &bytes))
    guard bytes > 0 else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(bytes) / MemoryLayout<AudioObjectID>.size)
    try check(AudioObjectGetPropertyData(id, &key, 0, nil, &bytes, &ids))
    return Array(ids.prefix(Int(bytes) / MemoryLayout<AudioObjectID>.size))
}

func parent(_ pid: pid_t) -> pid_t? {
    var query = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.size
    guard sysctl(&query, 4, &info, &size, nil, 0) == 0,
        size == MemoryLayout<kinfo_proc>.size
    else { return nil }
    return info.kp_eproc.e_ppid
}

func belongs(_ pid: pid_t, to root: pid_t, lookup: (pid_t) -> pid_t?) -> Bool {
    var current = pid
    var seen = Set<pid_t>()
    while current > 1 && seen.insert(current).inserted {
        if current == root { return true }
        guard let next = lookup(current) else { return false }
        current = next
    }
    return false
}

struct Target {
    let app: NSRunningApplication
    let bundle: String

    init(_ bundle: String) throws {
        let matches = NSRunningApplication.runningApplications(withBundleIdentifier: bundle)
        guard !bundle.isEmpty, matches.count == 1, let match = matches.first,
            match.processIdentifier > 1
        else { throw Failure("Select exactly one running application") }
        self.bundle = bundle
        app = match
    }

    func processes() throws -> [AudioObjectID] {
        guard !app.isTerminated,
            NSRunningApplication.runningApplications(withBundleIdentifier: bundle) == [app]
        else { throw Failure("Target exited or became ambiguous") }
        var selected: [AudioObjectID] = []
        for id in try objects(hardware, kAudioHardwarePropertyProcessObjectList) {
            guard let pid = try? property(id, kAudioProcessPropertyPID, pid_t(0)),
                belongs(pid, to: app.processIdentifier, lookup: parent)
            else { continue }
            selected.append(id)
        }
        return selected.sorted()
    }
}

enum Source {
    case app(Target)
    case recordAll

    var recordAll: Bool {
        if case .recordAll = self { return true }
        return false
    }
    func processes() throws -> [AudioObjectID] {
        switch self {
        case .app(let target): return try target.processes()
        case .recordAll: return []
        }
    }

    func description(for ids: [AudioObjectID]) throws -> CATapDescription {
        let tap: CATapDescription
        switch self {
        case .app(let target):
            if !ids.isEmpty {
                tap = CATapDescription(monoMixdownOfProcesses: ids)
            } else if #available(macOS 26, *) {
                tap = CATapDescription(monoMixdownOfProcesses: [])
                tap.bundleIDs = [target.bundle]
            } else {
                // Before bundle targeting, request consent on the silent helper itself.
                // The callback discards every buffer until a scoped tap replaces this one.
                let own = try objects(hardware, kAudioHardwarePropertyProcessObjectList).filter {
                    (try? property($0, kAudioProcessPropertyPID, pid_t(0))) == getpid()
                }
                guard !own.isEmpty else { throw Failure("Waiting for audio process") }
                tap = CATapDescription(monoMixdownOfProcesses: own)
            }
        case .recordAll:
            tap = CATapDescription(monoGlobalTapButExcludeProcesses: [])
        }
        guard tap.isExclusive == recordAll else { throw Failure("Unsafe tap configuration") }
        tap.name = "Listening Copilot"
        tap.isPrivate = true
        tap.muteBehavior = .unmuted
        return tap
    }
}

struct Route: Equatable {
    let device: AudioObjectID
    let transport: UInt32
    let rate: Double

    init(device: AudioObjectID) throws {
        guard device != 0 else { throw Failure("No audio device") }
        self.device = device
        transport = try property(device, kAudioDevicePropertyTransportType, UInt32(0))
        rate = try property(device, kAudioDevicePropertyNominalSampleRate, Double(0))
        guard rate > 0 else { throw Failure("Invalid device sample rate") }
    }

    init(device: AudioObjectID, transport: UInt32, rate: Double) {
        self.device = device
        self.transport = transport
        self.rate = rate
    }

    static func output() throws -> Route {
        try Route(device: property(hardware, kAudioHardwarePropertyDefaultOutputDevice, AudioObjectID(0)))
    }

    var bluetooth: Bool {
        // The macOS HAL reports hands-free profiles under Bluetooth. Its public
        // SDK has no separate kAudioDeviceTransportTypeBluetoothHandsFree constant.
        transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE
    }
}

struct Microphone: Equatable {
    let route: Route
    let stream: AudioObjectID

    private var priority: Int {
        switch route.transport {
        case kAudioDeviceTransportTypeBuiltIn: return 0
        case kAudioDeviceTransportTypeUSB, kAudioDeviceTransportTypeThunderbolt: return 1
        default: return 2
        }
    }

    static func select(defaultInput: Microphone, output: Route?, alternatives: () throws -> [Microphone])
        rethrows -> Microphone
    {
        // The input and output of one headset can have different device IDs.
        guard
            defaultInput.route.bluetooth
                || (output?.bluetooth == true && defaultInput.route.device == output?.device)
        else { return defaultInput }
        return try alternatives().filter { mic in
            // Never mistake a loopback or our own private tap for a room microphone.
            !mic.route.bluetooth && mic.route.device != defaultInput.route.device
                && mic.route.transport != kAudioDeviceTransportTypeAggregate
                && mic.route.transport != kAudioDeviceTransportTypeVirtual
        }.min { $0.priority < $1.priority } ?? defaultInput
    }

    private static func input(_ id: AudioObjectID) throws -> Microphone {
        guard try property(id, kAudioDevicePropertyDeviceIsAlive, UInt32(0)) != 0,
            let stream = try objects(id, kAudioDevicePropertyStreams, scope: kAudioDevicePropertyScopeInput)
                .first
        else { throw Failure("No live input stream") }
        return try Microphone(route: Route(device: id), stream: stream)
    }

    static func current(output: Route?) throws -> Microphone {
        let id = try property(hardware, kAudioHardwarePropertyDefaultInputDevice, AudioObjectID(0))
        return try select(defaultInput: input(id), output: output) {
            try objects(hardware, kAudioHardwarePropertyDevices).compactMap { try? input($0) }
        }
    }
}
