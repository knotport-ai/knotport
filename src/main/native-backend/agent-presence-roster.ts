import {
  PRESENCE_SUBJECTS_PER_VIEW,
  type PresenceActivityInput,
  type PresenceDelta
} from '../../shared/agent-presence'
import { requestRustDaemon } from './rust-daemon-client'

const SUBJECT_LIMIT = 2048
const ACTIVITY_LIMIT = 32
const LISTEN_TTL_MS = 1200
export const PRESENCE_RPC_OPTIONS = { timeoutMs: 1500 }

type Active = { activity: PresenceActivityInput; turn?: string }
type Session = {
  active: Map<string, Active>
  sent: Map<string, Active>
  settledTurns: Set<string>
  sequence: number
  generation: number
  dirty: boolean
}
type Payload =
  | { kind: 'activity'; activity: PresenceActivityInput }
  | { kind: 'settled'; id: string; terminal: boolean }
  | { kind: 'source_reset'; active: PresenceActivityInput[] }

export function validPresenceSubjects(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= PRESENCE_SUBJECTS_PER_VIEW &&
    new Set(value).size === value.length &&
    value.every((key: unknown) => typeof key === 'string' && /^[\x21-\x7e]{1,128}$/.test(key))
  )
}

export function parsePresenceUpdate(
  event: unknown
): { subscriptionId: number; frame: PresenceDelta } | null {
  if (
    !event ||
    typeof event !== 'object' ||
    !('event' in event) ||
    event.event !== 'presence.update'
  ) {
    return null
  }
  if (
    !('subscriptionId' in event) ||
    typeof event.subscriptionId !== 'number' ||
    !('frame' in event)
  ) {
    return null
  }
  const frame = event.frame
  if (
    !frame ||
    typeof frame !== 'object' ||
    !('kind' in frame) ||
    frame.kind !== 'delta' ||
    !('epoch' in frame) ||
    typeof frame.epoch !== 'string' ||
    !('revision' in frame) ||
    typeof frame.revision !== 'number' ||
    !('baseRevision' in frame) ||
    typeof frame.baseRevision !== 'number' ||
    !('upsert' in frame) ||
    !Array.isArray(frame.upsert) ||
    !('remove' in frame) ||
    !Array.isArray(frame.remove)
  ) {
    return null
  }
  return {
    subscriptionId: event.subscriptionId,
    frame: {
      kind: 'delta',
      epoch: frame.epoch,
      revision: frame.revision,
      baseRevision: frame.baseRevision,
      upsert: frame.upsert,
      remove: frame.remove
    }
  }
}

export class PresenceRoster {
  private readonly sessions = new Map<string, Session>()
  private sourceGeneration = 0

  constructor(
    private readonly isWatched: (subject: string) => boolean,
    private readonly onChange: (subject: string) => void
  ) {}

  activity(subject: string, activity: PresenceActivityInput, turn?: string): void {
    if (!Number.isSafeInteger(activity.startedAtMs) || activity.startedAtMs < 0) {
      return
    }
    let state = this.sessions.get(subject)
    if (!state) {
      if (!validPresenceSubjects([subject])) {
        return
      }
      if (this.sessions.size === SUBJECT_LIMIT) {
        const cutoff = Date.now() - LISTEN_TTL_MS
        const evict = [...this.sessions].find(([id, entry]) => {
          if (this.isWatched(id)) {
            return false
          }
          this.expireListen(entry, cutoff)
          return entry.active.size === 0
        })
        if (!evict) {
          return
        }
        this.sessions.delete(evict[0])
      }
      state = {
        active: new Map(),
        sent: new Map(),
        settledTurns: new Set(),
        sequence: 0,
        generation: ++this.sourceGeneration,
        dirty: true
      }
      this.sessions.set(subject, state)
    }
    if (turn && state.settledTurns.has(turn)) {
      return
    }
    const old = state.active.get(activity.id)
    if (
      old?.activity.kind === activity.kind &&
      old.activity.source === activity.source &&
      old.turn === turn
    ) {
      return
    }
    if (!old && state.active.size === ACTIVITY_LIMIT) {
      const room = [...state.active.values()].find((entry) => !entry.activity.requestRef)
      if (!room) {
        return
      }
      state.active.delete(room.activity.id)
    }
    state.active.set(activity.id, {
      activity: old ? { ...activity, startedAtMs: old.activity.startedAtMs } : activity,
      turn
    })
    this.changed(subject, state)
  }

  settle(subject: string, id: string): void {
    const state = this.sessions.get(subject)
    if (state?.active.delete(id)) {
      this.changed(subject, state)
    }
  }

  settleTurn(subject: string, turn: string): void {
    const state = this.sessions.get(subject)
    if (!state) {
      return
    }
    if (!state.settledTurns.has(turn)) {
      if (state.settledTurns.size === ACTIVITY_LIMIT) {
        const oldest = state.settledTurns.values().next().value
        if (oldest) {
          state.settledTurns.delete(oldest)
        }
      }
      state.settledTurns.add(turn)
    }
    for (const [id, entry] of state.active) {
      if (entry.turn === turn && !entry.activity.requestRef && !id.startsWith('child:')) {
        this.settle(subject, id)
      }
    }
  }

  children(subject: string, activities: readonly PresenceActivityInput[]): void {
    const current = new Set(activities.map((activity) => activity.id))
    for (const id of this.sessions.get(subject)?.active.keys() ?? []) {
      if (id.startsWith('child:') && !current.has(id)) {
        this.settle(subject, id)
      }
    }
    for (const activity of activities) {
      this.activity(subject, activity)
    }
  }

  forget(subject: string): void {
    const state = this.sessions.get(subject)
    if (state?.active.size) {
      state.active.clear()
      this.changed(subject, state)
    }
  }

  async synchronize(subject: string): Promise<boolean> {
    const state = this.sessions.get(subject)
    if (!state?.dirty) {
      return true
    }
    this.expireListen(state, Date.now() - LISTEN_TTL_MS)
    const active = new Map(state.active)
    const payloads: Payload[] = []
    if (state.sequence === 0) {
      payloads.push({
        kind: 'source_reset',
        active: [...active.values()].map((entry) => entry.activity)
      })
    } else {
      for (const id of state.sent.keys()) {
        if (!active.has(id)) {
          payloads.push({ kind: 'settled', id, terminal: !id.startsWith('child:') })
        }
      }
      for (const [id, entry] of active) {
        if (state.sent.get(id) !== entry) {
          payloads.push({ kind: 'activity', activity: entry.activity })
        }
      }
    }
    state.dirty = false
    if (payloads.length === 0) {
      return true
    }
    const result = await requestRustDaemon<{ acceptedThrough: number; resyncRequired: boolean }>(
      {
        op: 'presence-ingest',
        subject,
        generation: state.generation,
        events: payloads.map((payload, index) => ({
          sequence: state.sequence + index + 1,
          payload
        }))
      },
      PRESENCE_RPC_OPTIONS
    )
    if (!result || result.resyncRequired) {
      state.dirty = true
      if (result) {
        state.sequence = result.acceptedThrough
      }
      return false
    }
    state.sequence = result.acceptedThrough
    state.sent = active
    return true
  }

  needsSync(subject: string): boolean {
    return this.sessions.get(subject)?.dirty === true
  }

  reset(): void {
    for (const session of this.sessions.values()) {
      session.sequence = 0
      session.generation = ++this.sourceGeneration
      session.dirty = true
      session.sent.clear()
    }
  }

  private changed(subject: string, state: Session): void {
    state.dirty = true
    this.onChange(subject)
  }

  private expireListen(state: Session, cutoff: number): void {
    for (const [id, { activity }] of state.active) {
      if (
        (activity.kind === 'chat' || activity.kind === 'group') &&
        activity.startedAtMs < cutoff
      ) {
        state.active.delete(id)
        state.dirty = true
      }
    }
  }
}
