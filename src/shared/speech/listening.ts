import type { ListeningEvent } from './listening-protocol'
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
}
/** Only the owner window holds suggestions. The mini window asks for the latest one on expand. */
export type ListeningTip = { reason: string; draft: string; task?: string; resonance?: true }
export type ListeningDecision =
  | { action: 'skip' }
  | { action: 'unavailable' }
  | { action: 'create'; tip: ListeningTip }
  | { action: 'update'; targetId: string; tip: ListeningTip }

export const listeningLimits = {
  windowMs: 180000,
  finals: 20,
  suggestions: 5,
  messages: 5,
  text: 600
} as const

type TimedText = { timestamp: number; text: string }
export type ListeningContext = {
  transcript: (TimedText & { source: 'remote' | 'room-mic' | 'local-mic' })[]
  newCount: number
  suggestions: { id: string; reason: string; draft: string; editable: boolean }[]
  userMessages: TimedText[]
  canCreate: boolean
}

export type ListeningAction =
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
  control: (id: string, command: 'pause' | 'resume' | 'stop', run: string) => Promise<void>
  onSpeech: (callback: (run: string, event: ListeningEvent) => void) => () => void
  onReset: (callback: () => void) => () => void
  models: (botId: string) => Promise<ListeningModelPicker>
  suggest: (id: string, model: string, context: ListeningContext) => Promise<ListeningDecision>
  cancel: (id: string) => Promise<void>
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
    if (parsed === null) {
      return { action: 'skip' }
    }
    if (typeof parsed !== 'object' || !('action' in parsed)) {
      return null
    }
    if (parsed.action === 'skip') {
      return { action: 'skip' }
    }
    if (parsed.action !== 'create' && parsed.action !== 'update') {
      return null
    }
    const field = (value: unknown, max: number): string =>
      typeof value === 'string' && value.length <= max ? value.replace(/\p{Cc}/gu, ' ').trim() : ''
    const reason = field('reason' in parsed && parsed.reason, 240).replace(
      /^speaker unassigned[.:]?\s*/i,
      ''
    )
    const draft = field('draft' in parsed && parsed.draft, 320)
    const task = field('task' in parsed && parsed.task, 450)
    if (!reason || !draft || draft.startsWith('/')) {
      return null
    }
    const tip: ListeningTip = { reason, draft }
    if (
      'kind' in parsed &&
      (parsed.kind === 'commitment' || parsed.kind === 'decision' || parsed.kind === 'resonance') &&
      task &&
      !task.startsWith('/')
    ) {
      tip.task = task
      if (parsed.kind === 'resonance') {
        tip.resonance = true
      }
    }
    if (parsed.action === 'create') {
      return { action: 'create', tip }
    }
    const targetId = field('targetId' in parsed && parsed.targetId, 128)
    return targetId ? { action: 'update', targetId, tip } : null
  } catch {
    return null
  }
}
