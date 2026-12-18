import { stoppedStage } from './listening-stage'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { create } from 'zustand'
import {
  type ListeningSession,
  type ActiveListening,
  type Thread,
  listeningElapsed
} from './listening-session'

type State = { active: ActiveListening | null; threads: Record<string, Thread>; sequence: number }

// Renderer-only. Neither microphone transcripts nor suggestions belong in the agent journal.
export const useListening = create<State>(() => ({ active: null, threads: {}, sequence: 0 }))
// Meter updates should never rebuild chat rows or resync the floating panel.
export const useListeningLevel = create(() => ({ run: '', level: 0, hearing: false }))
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
