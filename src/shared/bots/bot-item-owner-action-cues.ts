import recognition from '../i18n/locales/input-recognition-zh.json'
// How a Needs you ask without explicit intent reads: its quick replies first, then its words. Decision
// cues outrank looser result-check wording, so a real choice never shows as a verification.
import type { BotItemOwnerActionKind } from './bot-item-owner-action'

const AUTH_OPTION = new RegExp(
  String.raw`^(?:approve(?:\s*(?:&|and)\s*run)?|always\s+trust(?:\b.*)?|allow(?:\s+(?:once|always))?|permit|authorize|grant(?:\s+access)?|deny|decline|reject|${recognition.botOwnerCues.authorizationOption})$`,
  'i'
)
const PASS_OPTION = new RegExp(
  String.raw`^(?:pass(?:es|ed)?|looks?\s+(?:good|right|ok|okay|great)|lgtm|verified|works?(?:\s+for\s+me)?|confirmed|all\s+good|good\s+to\s+go|ok(?:ay)?|yes,?\s*(?:looks?\s+(?:good|right)|works?|pass(?:es|ed)?|verified)|${recognition.botOwnerCues.passingOption})$`,
  'i'
)
const CHANGE_OPTION = new RegExp(
  String.raw`^(?:needs?\s+(?:changes?|tweaks?|work|fixes?|adjustment)|request\s+changes?|changes?\s+needed|changes?|fix(?:\s+.*)?|issue(?:\s+found)?|has\s+issues?|found\s+an?\s+issue|broken|still\s+broken|failed|not\s+working|doesn'?t\s+work|rework|${recognition.botOwnerCues.changesOption})$`,
  'i'
)
const BOOLEAN_OPTION = new RegExp(
  String.raw`^(?:yes|no|y|n|true|false|${recognition.botOwnerCues.booleanOption})$`,
  'i'
)

export function classifyOptions(
  labels: readonly string[]
): 'auth' | 'verify' | 'choice' | 'boolean' | 'none' {
  const trimmed = labels.map((label) => label.trim()).filter(Boolean)
  if (trimmed.length === 0) {
    return 'none'
  }
  if (trimmed.some((label) => AUTH_OPTION.test(label))) {
    return 'auth'
  }
  if (
    trimmed.some((label) => PASS_OPTION.test(label)) &&
    trimmed.some((label) => CHANGE_OPTION.test(label))
  ) {
    return 'verify'
  }
  if (trimmed.length >= 2) {
    return trimmed.every((label) => BOOLEAN_OPTION.test(label)) ? 'boolean' : 'choice'
  }
  return 'none'
}

const AUTH_OR_DECISION_CUES = [
  /\b(?:approve|authorize|permission\s+to|grant\s+access)\b/i,
  /\b(?:ok|okay)\s+to\s+(?:merge|push|deploy|delete|send|run|build|ship|proceed|post)\b/i,
  /\b(?:should\s+(?:i|we)|merge\s+(?:it\s+)?now|ship\s+(?:it\s+)?now|roll\s+out\b|keep\s+the\s+old)\b/i,
  /\b(?:which\s+\S+|choose\b|pick\s+(?:a|an|one|between|which)|select\s+(?:a|an|one|which)|do\s+you\s+(?:want|prefer)|prefer\b|decide\b)\b/i,
  /\btwo\s+calls?\s*:/i,
  /\b.+\s+or\s+.+\?\s*$/i,
  new RegExp(recognition.botOwnerCues.authorizationQuestion),
  new RegExp(recognition.botOwnerCues.decisionQuestion),
  // Confirming an action before it runs is authorizing it, not checking a result.
  /\bconfirm\s+(?:(?:that\s+)?(?:i|we)\s+(?:should|can|may)\b|(?:to\s+)?(?:delet|remov|merg|push|send|run|deploy|releas|publish|drop|reset|overwrit|force|wip|purg|revert)\w*)/i,
  new RegExp(recognition.botOwnerCues.confirmAction)
]

const VERIFY_CUES = [
  /\bready\s+for\s+(?:your\s+)?(?:verification|review|testing|check)\b/i,
  /\b(?:please|can\s+you|could\s+you)\s+(?:verify|test|try|check|inspect|review)\b/i,
  /\b(?:verify|test)\s+(?:that|whether|if|the|this|in\s+preview)\b/i,
  /\bconfirm\s+(?:it\s+works|the\s+fix|the\s+result|everything\s+looks|that\s+it)\b/i,
  /\bdoes\s+(?:it|this|the\s+\S+)\s+(?:work|pass|look\s+(?:good|right|ok|okay))\b/i,
  /\b(?:looks?\s+(?:good|right)\?|pass\s+verification|pass\s+or\s+(?:needs?\s+)?changes?)\b/i,
  new RegExp(recognition.botOwnerCues.verifyRequest)
]

// Checks of a delivered result in looser words; any decision cue outranks them.
const RESULT_CHECK_CUES = [
  // Open or try the delivered result, then confirm it: "open X and confirm …".
  /\b(?:open|launch|go\s+to|switch\s+to|head\s+to|navigate\s+to|look\s+at|try(?:\s+out)?|check\s+out|take\s+a\s+look\s+at|have\s+a\s+look\s+at|play\s+with)\b[^.?!\n]{1,80}?\b(?:and|then|to)\s+(?:confirm|verify|check|make\s+sure|see\s+(?:if|whether|that|how))\b/i,
  new RegExp(recognition.botOwnerCues.openResult),
  // Say so when it passes: "let me know if it passes".
  /\b(?:let\s+me\s+know|tell\s+me|reply|say)\s+(?:if|whether|once|when)\s+(?:it|this|that|everything|all|the\s+[\w-]+(?:\s+[\w-]+)?)\s+(?:passes|works|looks\s+(?:good|right|ok|okay|fine)|is\s+(?:good|ok|okay|fine|fixed|working|right)|checks?\s+out)\b/i,
  /\bif\s+(?:you(?:'re|\s+are)\s+(?:happy|satisfied)|it\s+(?:passes|works|looks\s+(?:good|right)))\b[^.?!\n]{0,40}?\b(?:let\s+me\s+know|tell\s+me|reply|say\s+so)\b/i,
  /\bconfirm\s+(?:that\s+)?(?:the\s+)?[\w-]+(?:\s+[\w-]+){0,3}\s+(?:works|passes|looks\s+(?:good|right|correct)|is\s+(?:fixed|working|correct|right))\b/i,
  new RegExp(recognition.botOwnerCues.confirmResult),
  new RegExp(recognition.botOwnerCues.satisfiedResponse),
  new RegExp(recognition.botOwnerCues.acknowledgeVerification)
]

// A no-option ask after a delivered result that asks to confirm it is a check of that result.
const DELIVERED_CUES = [
  /\b(?:merged|landed|deployed|redeployed|shipped|released|fixed|implemented|completed|is\s+complete)\b/i,
  new RegExp(recognition.botOwnerCues.deliveredChange)
]
const CONFIRM_ASK_CUES = [
  /\b(?:confirm|verify|check|test|re-?test|try|look\s+(?:at|over)|take\s+a\s+look|have\s+a\s+look|see\s+(?:if|whether|how))\b/i,
  new RegExp(recognition.botOwnerCues.confirmCheck)
]

const matchesAny = (patterns: readonly RegExp[], text: string): boolean =>
  patterns.some((pattern) => pattern.test(text))

export function inferIntentFromText(
  promptText: string,
  contextText: string,
  noOptions: boolean
): BotItemOwnerActionKind | null {
  const combined = [promptText, contextText].filter(Boolean).join('\n')
  for (const text of [promptText, combined]) {
    if (!text) {
      continue
    }
    const decision = matchesAny(AUTH_OR_DECISION_CUES, text)
    const verify = matchesAny(VERIFY_CUES, text)
    if (verify !== decision) {
      return verify ? 'verify' : 'decision'
    }
    if (!decision && matchesAny(RESULT_CHECK_CUES, text)) {
      return 'verify'
    }
  }
  return noOptions &&
    !matchesAny(AUTH_OR_DECISION_CUES, combined) &&
    matchesAny(CONFIRM_ASK_CUES, promptText) &&
    matchesAny(DELIVERED_CUES, combined)
    ? 'verify'
    : null
}
