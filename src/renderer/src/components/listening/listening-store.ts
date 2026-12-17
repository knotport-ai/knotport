import { stoppedStage } from './listening-stage'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { create } from 'zustand'
import type { Bot } from '../../../../shared/bot-types'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import {
  listeningLimits,
  type ListeningCommit,
  type ListeningContext,
  type ListeningTip,
  type ListeningStage,
  type ListeningWidget
} from '../../../../shared/speech/listening'

export type ListeningSession = {
  id: string
  bot: Bot
  bundle: string
  mic: boolean
  generation: number
  ai: string | null
  provisional?: boolean
  source: string
}
export type ActiveListening = ListeningSession & {
  contextSince: number
  userMessages: ListeningContext['userMessages']
  floating?: boolean
  phase: 'starting' | 'waiting' | 'live' | 'paused'
  settings?: 'screen' | 'microphone'
  run: string
  status?: string
  preview?: string
  replyPreview?: string
  stage?: ListeningStage
  evaluationControl?: 'retry' | 'cancel'
  startup?: ListeningWidget['startup']
  elapsedMs: number
  startedAt?: number
}
export type ListeningRow = {
  intentId?: string
  version?: number
  follows?: string
  amendment?: boolean
  completedItem?: string
  message: NativeChatMessage
  tip: ListeningTip
  text: string
  saved?: boolean
  dismissed?: boolean
  reviewDraft?: { scope?: string; targetId?: string }
  answer?: {
    scope: string
    drafted: boolean
    delegation?: 'pending' | { bot: Bot; sessionId: string; uid: string }
  }
}
export type ListeningPosition = { x: number; y: number }

type Thread = {
  position?: ListeningPosition
  stoppedElapsedMs?: number
  stoppedStage?: ListeningStage
  failure?: string
  settings?: 'screen' | 'microphone'
  pendingDraft?: string
  withdrawn?: string[]
  session: ListeningSession
  rows: ListeningRow[]
  timeline: { id: string; timestamp: number }[]
  recentTipIds: string[]
  unread: number
}
type State = { active: ActiveListening | null; threads: Record<string, Thread>; sequence: number }

// Renderer-only. Neither microphone transcripts nor suggestions belong in the agent journal.
export const useListening = create<State>(() => ({ active: null, threads: {}, sequence: 0 }))
// Meter updates should never rebuild chat rows or resync the floating panel.
export const useListeningLevel = create(() => ({ run: '', level: 0, hearing: false }))

export function listeningElapsed(
  { startedAt, elapsedMs }: Pick<ActiveListening, 'startedAt' | 'elapsedMs'>,
  now = Date.now()
): number {
  return elapsedMs + (startedAt === undefined ? 0 : Math.max(0, now - startedAt))
}
const runId = (): string => `listening-${createNonSecureContextUuid()}`

export function beginListening(session: ListeningSession): void {
  useListening.setState((state) => {
    if (state.active) {
      return state
    }
    const previous = state.threads[session.id]
    const threads = Object.fromEntries(
      Object.entries(state.threads)
        .filter(([id]) => id !== session.id)
        .slice(-7)
    )
    const tips = previous?.rows.slice() ?? []
    // Keep prior suggestions in chat without resurfacing one in the new widget.
    const last = tips.at(-1)
    if (last) {
      tips[tips.length - 1] = { ...last, dismissed: true }
    }
    threads[session.id] = {
      session,
      position: previous?.position,
      withdrawn: previous?.withdrawn,
      rows: tips,
      timeline: previous?.timeline ?? [],
      recentTipIds: [],
      unread: 0
    }
    return {
      active: {
        ...session,
        contextSince: Date.now(),
        userMessages: [],
        phase: 'starting',
        run: runId(),
        elapsedMs: 0
      },
      threads,
      sequence: previous ? state.sequence : state.sequence + 1
    }
  })
}

export function changeListening(
  id: string,
  command: 'retry' | 'cancel' | 'float' | 'pause' | 'resume' | 'stop' | 'read'
): void {
  useListening.setState((state) => {
    const thread = state.threads[id]
    if (command === 'read' && thread?.unread) {
      return { threads: { ...state.threads, [id]: { ...thread, unread: 0 } } }
    }
    const active = state.active
    if (!active || active.id !== id) {
      return state
    }
    if (command === 'cancel' || command === 'retry') {
      return { active: { ...active, evaluationControl: command } }
    }
    if (command === 'float') {
      return { active: { ...active, floating: !active.floating } }
    }
    if (command === 'stop') {
      return {
        active: null,
        threads: {
          ...state.threads,
          [id]: {
            ...thread,
            stoppedStage: stoppedStage(active.stage),
            stoppedElapsedMs: listeningElapsed(active)
          }
        }
      }
    }
    if (command === 'pause' && (active.phase === 'live' || active.phase === 'waiting')) {
      return {
        active: {
          ...active,
          phase: 'paused',
          stage: stoppedStage(active.stage),
          evaluationControl: undefined,
          elapsedMs: listeningElapsed(active),
          startedAt: undefined,
          preview: undefined,
          replyPreview: undefined,
          status: undefined,
          settings: undefined
        }
      }
    }
    if (command === 'resume' && active.phase === 'paused') {
      return { active: { ...active, phase: 'starting', run: runId(), stage: undefined } }
    }
    return state
  })
}

function editable(thread: Thread, row: ListeningRow): boolean {
  return (
    row === thread.rows.at(-1) &&
    !row.saved &&
    !row.dismissed &&
    !row.answer &&
    thread.pendingDraft !== row.message.id
  )
}

export function commitListening(run: string, commit: ListeningCommit): void {
  const { active, threads } = useListening.getState()
  if (active?.run !== run || (active.phase !== 'live' && active.phase !== 'waiting')) {
    return
  }
  const thread = threads[active.id]!
  const previous = thread.rows.findLast((row) => row.intentId === commit.intentId)
  if ((previous?.version ?? 0) >= commit.version) {
    return
  }
  if (commit.action === 'cancel-proposal') {
    if (previous && !previous.answer?.delegation) {
      updateListeningThread(active.id, (thread) => ({
        ...thread,
        withdrawn: [...(thread.withdrawn ?? []), previous.message.id]
      }))
    }
    return
  }
  if (commit.tip) {
    appendListening(run, commit.tip, undefined, commit)
  }
}

export function reviewable(rows: ListeningRow[], row: ListeningRow, withdrawn?: string[]): boolean {
  return (
    !withdrawn?.includes(row.message.id) &&
    (!row.intentId || rows.findLast((candidate) => candidate.intentId === row.intentId) === row)
  )
}

export function appendListening(run: string): void
export function appendListening(
  run: string,
  tip: ListeningTip,
  targetId?: string,
  commit?: ListeningCommit
): boolean
export function appendListening(
  run: string,
  tip?: ListeningTip,
  targetId?: string,
  commit?: ListeningCommit
): boolean | void {
  let appended = false
  useListening.setState((state) => {
    const { active } = state
    if (
      !active ||
      active.run !== run ||
      (tip
        ? active.phase !== 'live' && (!commit || active.phase !== 'waiting')
        : active.phase !== 'starting' && active.phase !== 'waiting')
    ) {
      return state
    }
    const { id } = active
    const thread = state.threads[id]!
    const live: ActiveListening = { ...active, phase: 'live' }
    if (!tip) {
      return {
        active: {
          ...live,
          status: undefined,
          settings: undefined,
          startup: undefined,
          startedAt: active.startedAt ?? Date.now()
        }
      }
    }
    const text = tip.reason
    if (targetId !== undefined) {
      const last = thread.rows.at(-1)
      if (
        !last?.tip ||
        last.message.id !== targetId ||
        thread.recentTipIds.at(-1) !== targetId ||
        !editable(thread, last)
      ) {
        return state
      }
      // A clarification appends after any intervening native turn.
    }
    if (
      !commit &&
      !tip.direct &&
      !targetId &&
      thread.rows
        .slice(-4)
        .some(
          (r) =>
            r.tip?.draft === tip.draft &&
            !!r.tip.task === !!tip.task &&
            Date.now() - (r.message.timestamp ?? 0) < 30000
        )
    ) {
      return state
    }
    const message: NativeChatMessage = {
      id: `listening:${createNonSecureContextUuid()}`,
      role: 'assistant',
      source: 'transcript',
      timestamp: Math.max(Date.now(), thread.timeline.at(-1)?.timestamp ?? 0),
      blocks: [{ type: 'text', text }]
    }
    appended = true
    const prior = commit
      ? thread.rows.findLast((row) => row.intentId === commit.intentId)
      : undefined
    const row: ListeningRow = { message, text, tip }
    if (commit) {
      row.intentId = commit.intentId
      row.version = commit.version
      row.follows = prior?.message.id
      if (prior && !prior.answer && prior.reviewDraft) {
        row.reviewDraft = prior.reviewDraft
      }
      row.amendment = !!prior && (prior.amendment || !!prior.answer?.delegation)
    } else if (targetId) {
      row.follows = targetId
    }
    const rows = [...thread.rows, row]
    // The next live projection places new private rows after any concurrent native turns.
    const recentTipIds = [...thread.recentTipIds, message.id].slice(-listeningLimits.suggestions)
    return {
      active,
      threads: {
        ...state.threads,
        [id]: { ...thread, rows, recentTipIds, unread: thread.unread + 1 }
      }
    }
  })
  return appended
}

export function updateListeningThread(id: string, update: (thread: Thread) => Thread): void {
  useListening.setState((state) => {
    const thread = state.threads[id]
    return thread ? { threads: { ...state.threads, [id]: update(thread) } } : state
  })
}

export function handleTipAction(
  id: string,
  rowId: string,
  action: 'draft' | 'save' | 'dismiss'
): void {
  updateListeningThread(id, (thread) => {
    const last = thread.rows.at(-1)
    if (
      !last?.tip ||
      last.message.id !== rowId ||
      last.dismissed ||
      thread.withdrawn?.includes(rowId)
    ) {
      return thread
    }
    if (action === 'draft') {
      return { ...thread, pendingDraft: rowId }
    }
    const row = action === 'save' ? { ...last, saved: true } : { ...last, dismissed: true }
    return { ...thread, rows: [...thread.rows.slice(0, -1), row] }
  })
}

export function clearListening(): void {
  useListening.setState({ active: null, threads: {}, sequence: 0 })
}

// Completion belongs to the requesting chat even after capture stops. Match
// the receipt again after every async read, including across account resets.
export function completeListeningItem(id: string, uid: string, answer: string): void {
  const text = Array.from(answer.trim().replace(/\s+/g, ' ')).slice(0, 240).join('')
  if (!text) {
    return
  }
  updateListeningThread(id, (thread) => {
    const source = thread.rows.find((row) => {
      const receipt = row.answer?.delegation
      return receipt && receipt !== 'pending' && receipt.uid === uid
    })
    if (!source || thread.rows.some((row) => row.completedItem === uid)) {
      return thread
    }
    const timestamp = Math.max(Date.now(), thread.timeline.at(-1)?.timestamp ?? 0)
    const message: NativeChatMessage = {
      id: `listening:${createNonSecureContextUuid()}`,
      role: 'assistant',
      source: 'transcript',
      timestamp,
      blocks: [{ type: 'text', text }]
    }
    const row: ListeningRow = {
      message,
      text,
      tip: { reason: text, draft: '' },
      completedItem: uid,
      follows: source.message.id
    }
    return {
      ...thread,
      unread: thread.unread + 1,
      rows: [...thread.rows, row]
    }
  })
}
