import AVFoundation
import Foundation
import Speech

// Transcribes one recorded audio file with Apple Speech and prints one JSON line on stdout.
// Knotport spawns it, so macOS attributes the Speech Recognition request to Knotport.app,
// whose Info.plist must carry NSSpeechRecognitionUsageDescription or TCC aborts this process.
// Keep these budgets in sync with MACOS_SPEECH_HELPER_TIMEOUT_MS in src/main/speech/macos-native-speech.ts.
let authorizationSeconds: TimeInterval = 30
let recognitionSeconds: TimeInterval = 60

struct OutputPayload: Encodable {
  let ok: Bool
  let text: String?
  let code: String?
  let message: String?
  let detectedLocale: String?
}

func emit(_ payload: OutputPayload) -> Never {
  let encoder = JSONEncoder()
  if let data = try? encoder.encode(payload), let json = String(data: data, encoding: .utf8) {
    FileHandle.standardOutput.write(Data((json + "\n").utf8))
  } else {
    FileHandle.standardOutput.write(Data("{\"ok\":false,\"code\":\"failed\",\"message\":\"Unable to encode speech output.\"}\n".utf8))
  }
  exit(0)
}

func emitError(_ code: String, _ message: String) -> Never {
  emit(OutputPayload(ok: false, text: nil, code: code, message: message, detectedLocale: nil))
}

// A process macOS kills cannot print JSON, so stderr records how far it got.
func enterStage(_ name: String) {
  FileHandle.standardError.write(Data("knotport-speech-stage=\(name)\n".utf8))
}

final class LockedBox<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var value: T
  init(_ value: T) { self.value = value }
  func set(_ next: T) {
    lock.lock()
    value = next
    lock.unlock()
  }
  func get() -> T {
    lock.lock()
    defer { lock.unlock() }
    return value
  }
}

func waitUntil(_ timeoutSeconds: TimeInterval, done: () -> Bool) -> Bool {
  let deadline = Date().addingTimeInterval(timeoutSeconds)
  while !done() {
    if Date() >= deadline { return false }
    _ = RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.02))
  }
  return true
}

func authorizeSpeech() {
  var status = SFSpeechRecognizer.authorizationStatus()
  if status == .notDetermined {
    let statusBox = LockedBox<SFSpeechRecognizerAuthorizationStatus?>(nil)
    SFSpeechRecognizer.requestAuthorization { next in statusBox.set(next) }
    guard waitUntil(authorizationSeconds, done: { statusBox.get() != nil }), let next = statusBox.get() else {
      emitError("timeout", "Timed out waiting for Speech Recognition permission. Try again.")
    }
    status = next
  }
  switch status {
  case .authorized: return
  case .denied, .restricted:
    emitError("permission_denied", "Allow Knotport to use Speech Recognition in System Settings > Privacy & Security > Speech Recognition, then try again.")
  default:
    emitError("unavailable", "Speech Recognition permission is undetermined. Try again.")
  }
}

func normalizeLocaleId(_ raw: String) -> String {
  let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "_", with: "-")
  let lower = cleaned.lowercased()
  if lower.hasPrefix("zh-hant") || lower.hasPrefix("zh-tw") { return "zh-TW" }
  if lower.hasPrefix("zh-hk") || lower.hasPrefix("zh-mo") { return "zh-HK" }
  if lower.hasPrefix("zh") { return "zh-CN" }
  if lower.hasPrefix("en") { return "en-US" }
  if lower.hasPrefix("ja") { return "ja-JP" }
  if lower.hasPrefix("ko") { return "ko-KR" }
  return cleaned
}

func primaryLangKey(_ localeId: String) -> String {
  return String(localeId.lowercased().split(separator: "-").first ?? "")
}

func resolveRecognizers(requestedLocale: String?) -> [(String, SFSpeechRecognizer)] {
  let raw = requestedLocale?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  let lower = raw.lowercased()
  let isAuto = raw.isEmpty || lower == "auto" || lower.hasPrefix("auto:")

  if !isAuto {
    let normalized = normalizeLocaleId(raw)
    let fallbackIds = [normalized, raw, normalizeLocaleId(Locale.current.identifier), "en-US"]
    for id in fallbackIds where !id.isEmpty {
      if let rec = SFSpeechRecognizer(locale: Locale(identifier: id)), rec.isAvailable {
        return [(id, rec)]
      }
    }
    emitError("unavailable", "Speech Recognition is unavailable for this language on this Mac.")
  }

  var hints: [String] = []
  if lower.hasPrefix("auto:") {
    let tail = raw.dropFirst(5)
    hints = tail.split(separator: ",").map { normalizeLocaleId(String($0)) }.filter { !$0.isEmpty }
  }
  let preferred = Locale.preferredLanguages.map(normalizeLocaleId).filter { !$0.isEmpty }
  let currentId = normalizeLocaleId(Locale.current.identifier)

  var orderedIds: [String] = []
  var seenLangs = Set<String>()
  func appendUnique(_ id: String) {
    let key = primaryLangKey(id)
    guard !id.isEmpty, !key.isEmpty, !seenLangs.contains(key) else { return }
    seenLangs.insert(key)
    orderedIds.append(id)
  }

  for id in hints { appendUnique(id) }
  for id in preferred { appendUnique(id) }
  appendUnique(currentId)

  let hasZhHintOrPref = hints.contains { primaryLangKey($0) == "zh" } || preferred.contains { primaryLangKey($0) == "zh" }
  if seenLangs == ["en"] && hasZhHintOrPref { appendUnique("zh-CN") }
  if seenLangs == ["zh"] { appendUnique("en-US") }
  if orderedIds.isEmpty { appendUnique("en-US") }

  var available: [(String, SFSpeechRecognizer)] = []
  for id in orderedIds {
    if let rec = SFSpeechRecognizer(locale: Locale(identifier: id)), rec.isAvailable {
      available.append((id, rec))
      if available.count >= 3 { break }
    }
  }
  if available.isEmpty {
    for id in [currentId, "en-US"] {
      if let rec = SFSpeechRecognizer(locale: Locale(identifier: id)), rec.isAvailable {
        available.append((id, rec))
        break
      }
    }
  }
  if available.isEmpty {
    emitError("unavailable", "Speech Recognition is unavailable for this language on this Mac.")
  }
  return available
}

func isHanScalar(_ scalar: UnicodeScalar) -> Bool {
  let v = scalar.value
  return (v >= 0x4E00 && v <= 0x9FFF) || (v >= 0x3400 && v <= 0x4DBF)
}

func hasRepeatedCharRun(_ text: String, threshold: Int) -> Bool {
  var prev: Character? = nil
  var run = 0
  for ch in text where !ch.isWhitespace {
    if ch == prev {
      run += 1
      if run >= threshold { return true }
    } else {
      prev = ch
      run = 1
    }
  }
  return false
}

func scoreTranscription(_ transcription: SFTranscription, localeId: String) -> Double {
  let text = transcription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !text.isEmpty else { return -10.0 }

  let allConfs = transcription.segments.map { Double($0.confidence) }
  let hasNonZeroConf = allConfs.contains { $0 > 0.0 }
  let meanConf = (!allConfs.isEmpty && hasNonZeroConf)
    ? allConfs.reduce(0.0, +) / Double(allConfs.count)
    : 0.55
  var score = meanConf

  if hasRepeatedCharRun(text, threshold: 4) { score -= 0.65 }

  let nonSpaceChars = text.filter { !$0.isWhitespace }
  if nonSpaceChars.count <= 1 { score -= 0.25 }

  let tokens = text.lowercased().split { $0.isWhitespace || $0.isPunctuation }.map(String.init)
  if tokens.count >= 3 {
    let uniqueRatio = Double(Set(tokens).count) / Double(tokens.count)
    if uniqueRatio < 0.55 { score -= 0.35 }
    let singleCharCount = tokens.filter { $0.count == 1 && $0.unicodeScalars.allSatisfy { $0.isASCII } }.count
    if Double(singleCharCount) / Double(tokens.count) >= 0.6 { score -= 0.45 }
  }

  let hanCount = text.unicodeScalars.filter(isHanScalar).count
  let latinWords = tokens.filter { $0.count >= 2 && $0.unicodeScalars.allSatisfy { $0.isASCII && CharacterSet.letters.contains($0) } }.count
  let langKey = primaryLangKey(localeId)
  if langKey == "zh" && hanCount >= 2 && meanConf >= 0.45 { score += 0.08 }
  if langKey == "en" && latinWords >= 2 && hanCount == 0 && meanConf >= 0.50 { score += 0.04 }
  return score
}

enum CandidateOutcome {
  case success(localeId: String, text: String, score: Double)
  case error(code: String, message: String)
}

func mapRecognitionError(_ error: NSError) -> CandidateOutcome {
  let description = error.localizedDescription
  let lower = description.lowercased()
  // Apple localizes the description, so the domain and code identify it in every system language.
  if (error.domain == "kLSRErrorDomain" && error.code == 201) || lower.contains("dictation are disabled") {
    return .error(code: "dictation_disabled", message: "Siri and Dictation are disabled")
  }
  if error.code == 1110 || error.code == 203 || lower.contains("no speech") {
    return .error(code: "no_speech", message: "No recognizable speech was found in this recording.")
  }
  if lower.contains("not authorized") || lower.contains("denied") || lower.contains("permission") {
    return .error(code: "permission_denied", message: "Allow Knotport to use Speech Recognition in System Settings > Privacy & Security > Speech Recognition, then try again.")
  }
  return .error(code: "failed", message: description.isEmpty ? "Speech Recognition could not transcribe this recording." : description)
}

// Run one recognizer cleanly to avoid Apple on-device Speech XPC rejecting concurrent tasks with error 1110.
func recognizeCandidate(localeId: String, recognizer: SFSpeechRecognizer, audioUrl: URL, timeoutSeconds: TimeInterval) -> CandidateOutcome {
  let request = SFSpeechURLRecognitionRequest(url: audioUrl)
  request.shouldReportPartialResults = false
  request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
  let outcomeBox = LockedBox<CandidateOutcome?>(nil)
  let task = recognizer.recognitionTask(with: request) { result, error in
    if outcomeBox.get() != nil { return }
    if let error = error as NSError? {
      outcomeBox.set(mapRecognitionError(error))
      return
    }
    guard let result = result, result.isFinal else { return }
    let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty {
      outcomeBox.set(.error(code: "no_speech", message: "No recognizable speech was found in this recording."))
    } else {
      outcomeBox.set(.success(localeId: localeId, text: text, score: scoreTranscription(result.bestTranscription, localeId: localeId)))
    }
  }
  let finished = waitUntil(timeoutSeconds) { outcomeBox.get() != nil }
  if !finished {
    task.cancel()
    return .error(code: "timeout", message: "Speech Recognition timed out. Try transcribing again.")
  }
  task.finish()
  return outcomeBox.get() ?? .error(code: "no_speech", message: "No recognizable speech was found in this recording.")
}

let args = CommandLine.arguments
guard args.count >= 2 else { emitError("failed", "Missing audio file path.") }
let audioPath = args[1]
let requestedLocale = args.count >= 3 ? args[2] : nil
guard FileManager.default.fileExists(atPath: audioPath) else {
  emitError("failed", "Voice recording audio is unavailable.")
}

enterStage("authorization")
authorizeSpeech()
enterStage("recognition")
let candidates = resolveRecognizers(requestedLocale: requestedLocale)
let audioUrl = URL(fileURLWithPath: audioPath)
let perCandidateTimeout = recognitionSeconds / Double(candidates.count)

var bestSuccess: (localeId: String, text: String, score: Double)? = nil
var bestError: (code: String, message: String)? = nil
let errorPriority = ["dictation_disabled": 6, "permission_denied": 5, "unavailable": 4, "timeout": 3, "no_speech": 2, "failed": 1]

for (localeId, recognizer) in candidates {
  let outcome = recognizeCandidate(localeId: localeId, recognizer: recognizer, audioUrl: audioUrl, timeoutSeconds: perCandidateTimeout)
  switch outcome {
  case .success(let loc, let text, let score):
    if bestSuccess == nil || score > bestSuccess!.score {
      bestSuccess = (loc, text, score)
    }
  case .error(let code, let message):
    if bestError == nil || (errorPriority[code] ?? 0) > (errorPriority[bestError!.code] ?? 0) {
      bestError = (code, message)
    }
  }
}

if let winner = bestSuccess {
  emit(OutputPayload(ok: true, text: winner.text, code: nil, message: nil, detectedLocale: winner.localeId))
}
if let err = bestError {
  emitError(err.code, err.message)
}
emitError("no_speech", "No recognizable speech was found in this recording.")
