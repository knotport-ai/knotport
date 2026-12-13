export const PRESENCE_SUBJECTS_PER_VIEW = 32

export type PresenceActivityKind =
  | 'chat'
  | 'group'
  | 'watch'
  | 'search'
  | 'read'
  | 'inspect'
  | 'delegate_research'
  | 'respond'
  | 'edit'
  | 'command'
  | 'workflow'
  | 'delegate_work'
  | 'other_tool'
  | 'question'
  | 'approval'
  | 'owner_approval'

export type PresenceSource =
  | 'chat_message'
  | 'group_message'
  | 'provider'
  | 'background_task'
  | 'subagent_result'

export type PresenceActivityInput = {
  id: string
  kind: PresenceActivityKind
  source: PresenceSource
  startedAtMs: number
  requestRef?: string
}

type Activity<K extends PresenceActivityKind> = Omit<PresenceActivityInput, 'kind'> & {
  kind: K
  updatedAtMs: number
  endedAtMs?: number
  salience: { score: number; reason: 'direct_address' | 'observed_activity' }
}

export type PresenceLane =
  | { kind: 'listen'; activities: Activity<'chat' | 'group' | 'watch'>[] }
  | {
      kind: 'research'
      activities: Activity<'search' | 'read' | 'inspect' | 'delegate_research'>[]
    }
  | {
      kind: 'do'
      activities: Activity<
        'respond' | 'edit' | 'command' | 'workflow' | 'delegate_work' | 'other_tool'
      >[]
    }
  | { kind: 'wait_for_you'; activities: Activity<'question' | 'approval' | 'owner_approval'>[] }

export type PresenceSnapshot = {
  subject: string
  availability: 'live' | 'stale' | 'unavailable'
  updatedAtMs: number
  lanes: PresenceLane[]
}

export type PresenceFull = {
  kind: 'full'
  epoch: string
  revision: number
  subjects: PresenceSnapshot[]
}

export type PresenceDelta = {
  kind: 'delta'
  epoch: string
  baseRevision: number
  revision: number
  upsert: PresenceSnapshot[]
  remove: string[]
}

export type PresenceFrame = PresenceFull | PresenceDelta

export type AgentPresenceApi = {
  subscribe: (subjects: readonly string[], onFrame: (frame: PresenceFrame) => void) => () => void
  snapshot: (subjects: readonly string[]) => Promise<PresenceFull>
}

export function unavailablePresence(subjects: readonly string[]): PresenceFull {
  return {
    kind: 'full',
    epoch: 'unavailable',
    revision: 0,
    subjects: subjects.map((subject) => ({
      subject,
      availability: 'unavailable',
      updatedAtMs: 0,
      lanes: []
    }))
  }
}
