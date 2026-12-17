import type { ListeningEvent, SpeechEvidence } from './listening-protocol'
export type ListeningModelPicker = { models: string[]; selected: string | null }

// Outside the bundle identifier alphabet. Only an explicit picker choice can request a global tap.
export const recordAllSource = ':record-all:'
export type ListeningSource = { bundle: string; name: string }
export type ListeningInput = {
  id: string
  run: string
  bundle: string
  mic: boolean
  generation: number
  ai: string | null
  provisional?: boolean
}
/** Only the owner window holds suggestions. The mini window asks for the latest one on expand. */
export type ListeningTip = {
  reason: string
  draft: string
  task?: string
  resonance?: true
  direct?: true
  topic?: string
}
export type ListeningOutcome =
  | 'canceled'
  | 'superseded'
  | 'timeout'
  | 'unavailable'
  | 'skip'
  | 'accepted'
export type ListeningStage = 'provisional' | 'heard' | 'evaluating' | 'delayed' | ListeningOutcome
export type IntentOutcome =
  | 'wait'
  | 'ignore'
  | 'answer'
  | 'clarify'
  | 'propose'
  | 'refine'
  | 'cancel-proposal'
export type IntentDecision = {
  action: IntentOutcome
  evidence: [number, number]
  priorIntentId?: string
  tip?: ListeningTip
}
export type ListeningCommit = {
  intentId: string
  version: number
  action: IntentOutcome
  tip?: ListeningTip
}
export type ListeningLoopEvent = {
  kind: 'intent'
  stage: ListeningStage
  commit?: ListeningCommit
  replyPreview?: string
}
export type ListeningHistory = Pick<ListeningContext, 'userMessages'> & { delegated: string[] }
export type ListeningDecision = IntentDecision | { action: 'canceled' | 'timeout' }

export const listeningLimits = {
  windowMs: 180000,
  finals: 20,
  suggestions: 5,
  messages: 5,
  text: 600
} as const

type TimedText = { timestamp: number; text: string }
export type ListeningContext = {
  transcript: (TimedText & {
    offset?: number
    source: 'remote' | 'room-mic' | 'local-mic'
    evidence?: SpeechEvidence
    uncertain?: true
  })[]
  provisional?: boolean
  queueMs?: number
  newCount: number
  suggestions: {
    id: string
    reason: string
    draft: string
    editable: boolean
    delegated?: boolean
    task?: string
  }[]
  userMessages: TimedText[]
  canCreate: boolean
}

export type ListeningAction =
  | 'retry'
  | 'cancel'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'return'
  | 'read'
  | 'draft'
  | 'save'
  | 'dismiss'
export type ListeningWidget = {
  id: string
  paused: boolean
  run?: string
  stage?: ListeningStage
  stageLabel?: string
  caption?: string
  stoppedLabel?: string
  controlLabel?: string
  hasDraft?: boolean
  floating?: boolean
  startup?: { label: string; detail: string; percent: number }
  elapsedMs?: number
  startedAt?: number
  source: string
  unread: number
  latest: string
  rowId?: string
  saved?: boolean
  dark: boolean
}

export type ListeningBridge = {
  sources: () => Promise<{ generation: number; sources: ListeningSource[] }>
  start: (input: ListeningInput) => Promise<void>
  control: (
    id: string,
    command: 'retry' | 'cancel' | 'pause' | 'resume' | 'stop',
    run: string
  ) => Promise<void>
  onSpeech: (
    callback: (run: string, event: ListeningEvent | ListeningLoopEvent) => void
  ) => () => void
  onReset: (callback: () => void) => () => void
  models: (botId: string) => Promise<ListeningModelPicker>
  history: (run: string, history: ListeningHistory) => Promise<void>
  transcript: (id: string, mode: 'check' | 'read') => Promise<string | null>
  widget: (state: ListeningWidget | null) => Promise<void>
  onAction: (listener: (id: string, action: ListeningAction, rowId?: string) => void) => () => void
}

/** Provider output is untrusted plain text. Only a reviewed scope may be delegated by click. */
export function parseListeningDecision(text: string): ListeningDecision | null {
  try {
    const parsed: unknown = JSON.parse(
      text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')
    )
    if (!parsed || typeof parsed !== 'object' || !('action' in parsed)) {
      return null
    }
    const field = (value: unknown, max: number): string =>
      typeof value === 'string' && value.length <= max ? value.replace(/\p{Cc}/gu, ' ').trim() : ''
    const action = parsed.action

    if (
      action !== 'wait' &&
      action !== 'ignore' &&
      action !== 'answer' &&
      action !== 'clarify' &&
      action !== 'propose' &&
      action !== 'refine' &&
      action !== 'cancel-proposal'
    ) {
      return null
    }
    const range = 'evidence' in parsed && parsed.evidence
    if (
      !Array.isArray(range) ||
      range.length !== 2 ||
      !range.every(Number.isSafeInteger) ||
      range[0] < 1 ||
      range[1] < range[0]
    ) {
      return null
    }
    const intent: IntentDecision = { action, evidence: [range[0], range[1]] }
    const prior = field('priorIntentId' in parsed && parsed.priorIntentId, 128)
    if (
      !prior &&
      (action === 'refine' || action === 'cancel-proposal' || 'priorIntentId' in parsed)
    ) {
      return null
    }
    if (prior) {
      intent.priorIntentId = prior
    }
    if (action === 'wait' || action === 'ignore' || action === 'cancel-proposal') {
      return intent
    }
    const reason = field('reason' in parsed && parsed.reason, 240).replace(
      /^speaker unassigned[.:]?\s*/i,
      ''
    )
    const draft = field('draft' in parsed && parsed.draft, 320)
    const task = field('task' in parsed && parsed.task, 450)
    const direct =
      action === 'answer' ||
      action === 'clarify' ||
      action === 'refine' ||
      ('direct' in parsed && parsed.direct === true)
    if (
      !reason ||
      reason.startsWith('/') ||
      (!draft && (!direct || 'draft' in parsed)) ||
      draft.startsWith('/')
    ) {
      return null
    }
    const tip: ListeningTip = { reason, draft }
    if (direct) {
      tip.direct = true
    }
    const topic = field('topic' in parsed && parsed.topic, 80)
    if (topic) {
      tip.topic = topic
    }
    if ('task' in parsed) {
      if ((action !== 'propose' && action !== 'refine') || !task || task.startsWith('/')) {
        return null
      }
      tip.task = task
      if ('kind' in parsed && parsed.kind === 'resonance') {
        tip.resonance = true
      }
    }
    return { ...intent, tip }
  } catch {
    return null
  }
}
