// What the owner's CLI and window are told about attached agents. No shape here has a place for a token.
import type { BotConnectorPermissionMode } from '../context-adapters/types'
import type { ExternalClientTransport, HubYield } from './hub-clients'
import type { HubToolGroup } from './hub-tool-groups'

export type HubClientGroupView = {
  group: HubToolGroup
  mode: BotConnectorPermissionMode
  /** Nobody chose the mode: it is what an attached agent starts with. */
  isDefault: boolean
  allowedRepos?: readonly string[]
  accounts?: readonly string[]
  mcpServers?: readonly string[]
  /** The agent already reaches the service its own way. */
  own?: HubYield
}

export type HubClientView = {
  id: string
  agent: string
  label: string
  transport: ExternalClientTransport
  file: string | null
  entryName: string | null
  createdAt: number
  lastSeenAt: number | null
  groups: HubClientGroupView[]
}

/** A service the agent keeps to itself, and what it uses there. */
export type HubSkippedGroup = { group: HubToolGroup; to: HubYield['to'] }

export type HubAttachAnswer = {
  status: 'planned' | 'attached' | 'rotated' | 'already_attached'
  agent: string
  label: string
  /** In a plan, only for an agent that is attached now. */
  clientId?: string
  file: string
  entryName: string
  /** The entry as the file spells it, its token left out. */
  entry: Record<string, unknown>
  offered: HubToolGroup[]
  skipped: HubSkippedGroup[]
}

/** The entry Knotport wrote for an agent, its token left out. */
export type HubClientEntry = Pick<HubAttachAnswer, 'entry'> & {
  file: string | null
  entryName: string | null
}

export type HubDetachAnswer = {
  clientId: string
  label: string
  file: string | null
  /** `edited`: the owner changed the entry; `unreadable`: the file doesn't parse. Both stay as they are. */
  entry: 'removed' | 'absent' | 'edited' | 'unreadable'
  keptGrants: boolean
}

export type HubDoctorCheck = { ok: boolean; about: string; detail?: string }
