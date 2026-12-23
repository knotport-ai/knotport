import type { AgentSandboxLaunchOptions } from '../../../security/universal-agent-sandbox'
import type { GuardExecPolicy } from '../../../security/knotport-guard-bridge'
import type { ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'
import type { ResolvedTurnToolPolicy } from '../../../bots/shared-groups/non-owner-tool-policy'
import type { SessionMcpTools } from '../../../mcp-servers/session-mcp-tools'
import type { AgentSessionJournalIdentity } from '../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentCommandSettings } from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import type {
  NativeChatVisualsLaunch,
  PrepareNativeChatVisuals
} from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import type { LinkedSkills } from '../../../native-chat/native-chat-skill-roots'
import type { StructuredAgentLaunchPart } from './structured-launch-request'

/** Where a launch's shared inputs come from. */
export type StructuredAgentLaunchSources = {
  store: Pick<
    AgentSessionRecordStore,
    'selectWritableRecord' | 'requireWritableRecord' | 'pinLaunchDirectory'
  >
  resolveWorkspacePath: (workspaceId: string) => Promise<string>
  resolveBaseEnvironment: () => Promise<Record<string, string>>
  /** The base environment with the user's overlay for `agent` laid over it. */
  resolveAgentEnvironment: (agent: string) => Promise<Record<string, string>>
  resolveAgentLaunchEnv?: (agent: string) => Record<string, string>
  resolveSessionEnv?: (record: AgentSessionRecord) => Promise<Record<string, string>>
  resolveCommandSettings?: () => StructuredAgentCommandSettings
  prepareVisuals?: PrepareNativeChatVisuals
  /** Standing instructions the agent's own system prompt carries for this session; null adds none. */
  resolveInstructions?: (
    record: AgentSessionRecord,
    launchDirectory: string,
    /** How to use the linked projects' skills, as `linkedSkillsSection` writes it; null for none. */
    linkedSkills: string | null,
    /** See `StructuredAgentDefinition.instructionsEachStart`. */
    eachStart: boolean
  ) => Promise<string | null>
  /** Rereads the base environment after a lookup that started at `askedAt` found no program in
   *  it; absent never retries. */
  refreshAfterMissingProgram?: (askedAt: number) => Promise<void>
  /** How a session may only read (a bot's look-around or tidy-up); absent or null: it isn't. */
  readOnlySession?: (sessionId: string) => ReadOnlySessionMode | null
  resolveSessionSandbox?: (record: AgentSessionRecord) => Promise<AgentSandboxLaunchOptions>
  /** The frozen policy of a session held to someone other than the owner; absent or null: none. */
  confinedSessionPolicy?: (sessionId: string) => ResolvedTurnToolPolicy | null
  /** Work every launch of this session waits for, read-only ones too; a rejection stops the launch. */
  prepareLaunch?: (record: AgentSessionRecord, launchDirectory: string) => Promise<void>
  /** The MCP servers Knotport adds to the session: a bot's own, and the host's list; absent adds none. */
  resolveToolServers?: (
    record: AgentSessionRecord,
    launchDirectory: string,
    /** The launch's agent runs under the terminal daemon, so its tools may reach a daemon front. */
    relays: boolean,
    spawnToken?: string
  ) => Promise<SessionMcpTools>
  /** A bot's linked-skills folder and the projects in it, scanned for this launch; absent: none. */
  resolveLinkedSkills?: (record: AgentSessionRecord) => Promise<LinkedSkills>
  /** A bot's own skill folders (skills/<name> in its home), for an agent to load directly; absent: none. */
  resolveOwnSkills?: (record: AgentSessionRecord) => Promise<readonly string[]>
  /** The agent loaded fewer linked skills than its instructions said; this section replaces it. */
  reportLinkedSkills?: (sessionId: string, linkedSkills: string | null) => void
}

/** Resolve each input lazily once in agent-defined order; refusals before directory reads leave floating records unpinned. */
export type StructuredAgentLaunchBasis = {
  /** Exists, belongs to this agent, runs on this host, and pins what this agent drives. */
  record: AgentSessionRecord
  launchDirectory(): Promise<string>
  baseEnvironment(): Promise<Record<string, string>>
  /** The user's overlay for this agent; empty when none. */
  launchEnv(): Record<string, string>
  /** The base environment with the user's overlay laid over it. */
  environment(): Promise<Record<string, string>>
  /** Null when the chat gets no visuals. */
  visuals(): Promise<NativeChatVisualsLaunch | null>
  /** Null when there are none. A resumed conversation keeps the ones it started with, in both agents. */
  instructions(linkedSkills?: string | null): Promise<string | null>
  /** The MCP servers Knotport adds (a bot's own and the host's list); none for a read-only session.
   *  `relays`: the part starts this launch's agent under the terminal daemon; the first call decides. */
  toolServers(relays?: boolean): Promise<SessionMcpTools>
  /** The bot's linked-skills folder the chat loads beside the agent's own; none for any other chat. */
  linkedSkills(): Promise<LinkedSkills>
  /** The bot's own skill folders; none for any other chat. */
  ownSkills(): Promise<readonly string[]>
  /** After launch, when the agent turned the linked skill roots down. */
  linkedSkillsRefused(linkedSkills: string | null): void
  commandSettings(): StructuredAgentCommandSettings
  /** After a missing program, refresh both environment reads together; absent means no retry. */
  refreshAfterMissingProgram?: (askedAt: number) => Promise<void>
  /** The permission mode the host decided this start runs with; absent asks. */
  permissionMode?: AgentChatPermissionChoice
  /** The session may only read: the agent's part adds its own enforcement of this mode. */
  readOnly: ReadOnlySessionMode | null
  /** The run needs no tools (`toolFreeSession`): it gets no skills either, and a part that can't
   *  turn tools off refuses every request and stops the run at its first tool call. */
  toolFree: boolean
  /** Non-null when this session's tools are cut off (`enforcesToolConfinement`). */
  confinedPolicy?: ResolvedTurnToolPolicy | null
  /** The session is held to someone other than the owner, whether or not its tools are cut off: it
   *  shares no process with the owner's chats, and no command is approved on the owner's behalf. */
  nonOwner?: boolean
  /** Present for such a session that keeps its tools: its conversation's own folder while it may edit files
   *  there without asking, else null. Read at each use, since the owner may set the bot to ask meanwhile. */
  conversationEditFolder?: () => string | null
  /** Likewise its folder while ordinary commands need no approval there, else null. */
  trustedCommandFolder?: () => string | null
  /** The shell rules for such a session, checked before each command whatever else allows it. */
  shellGuardPolicy?: GuardExecPolicy | null
}

/** An agent's own part of a launch; it sees the session, never the spawn token. */
export type StructuredAgentLaunchPartResolver<L> = (
  basis: StructuredAgentLaunchBasis,
  identity: AgentSessionJournalIdentity
) => Promise<StructuredAgentLaunchPart<L>>
