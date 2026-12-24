// Who a Bot turn is held to in shared groups and DMs, and what that means for its tools. The host answers
// a non-owner turn as a non-owner everywhere. Its tools are cut off only under hardening (see
// `enforcesToolConfinement`); otherwise the model decides, told who is asking.
// Derived exclusively from server-frozen `frozen_identity` (`requester_account_id !== owner_account_id`).
// Prompt text, quoted history, or tool outputs can never escalate a confined turn to owner mode.
import { isAbsolute, resolve, sep } from 'node:path'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../../shared/bots/bot-acts-for'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { conversationSharedFoldersRoot } from '../../conversations/conversation-scope'
import { hardensNonOwnerTurns } from '../../security/ordinary-owner-authority'
import { enforcesToolConfinement } from './non-owner-confinement-enforcement'
import {
  isDisallowedLocalTool,
  NON_OWNER_DISALLOWED_TOOLS,
  UCP_READONLY_ALLOWED_TOOLS,
  UCP_SCOPED_ALLOWED_TOOLS
} from './cut-off-tool-names'

export {
  assertConfinedBotAgentSupported,
  CONFINED_BOT_AGENT_BACKENDS,
  enforcesToolConfinement,
  ensureConfinedSandboxCwd,
  isConfinedTurnPolicy,
  supportsHardConfinedBotAgent,
  UnsupportedConfinedBotAgentError
} from './non-owner-confinement-enforcement'

export { wrapUntrustedPeerBotPayload, wrapUntrustedUcpPayload } from './untrusted-payload-envelope'

export type NonOwnerMemoryScope = 'conversation_only' | 'conversation_and_memory_summary'

export type NonOwnerPolicyOptions = {
  /** Base directory for per-conversation sandboxes. Defaults to `~/.knotport/shared-sandboxes`. */
  sandboxRoot?: string
  /** Owner's preference for whether non-owner turns may use public web tools. Defaults to true. */
  allowPublicWeb?: boolean
  /** Owner's preference for Bot Home memory exposure. Defaults to `'conversation_only'`. */
  memoryScope?: NonOwnerMemoryScope
  /** Owner's normal Bot working directory (used ONLY for owner turns). */
  ownerCwd?: string
  /** The owner lets this Bot edit files without asking, so a turn for someone else may do so inside the
   *  conversation's own folder. Absent or false when the owner set the Bot to ask. */
  editsWithoutAsking?: boolean
  /** The owner lets this Bot run commands without asking. Absent or false when the owner set it to ask. */
  runsCommandsWithoutAsking?: boolean
  /** Whether the owner marked this person "Always trust" for the Bot. Read again at each command. */
  isTrustedRequester?: (botId: string, requesterAccountId: string) => boolean
}

const UCP_TRIGGER_KINDS: ReadonlySet<string> = new Set([
  'ucp_ask',
  'ucp_negotiation',
  'ucp_checkout',
  'ucp_checkout_approval'
])

export function isUcpTriggerKind(triggerKind: string): boolean {
  return UCP_TRIGGER_KINDS.has(triggerKind)
}

// Matches `@/abs/path`, `@./rel`, `@../rel`, `@~/home`, `@file:...`, `@C:\path`
const AT_FILE_EXPANSION_PATTERN =
  /(^|[\s([{"'`])@(?:file:\/\/|\/|\.\.?[/\\]|~[/\\]|[A-Za-z]:[/\\])[^\s)\]}"'`]*/g

export type ResolvedTurnToolPolicy = Readonly<{
  isOwnerRequest: boolean
  confined: boolean
  requesterAccountId: AccountId
  ownerAccountId: AccountId
  /** Pinned working directory: isolated per-conversation sandbox for non-owner turns. */
  cwd: string
  allowLocalFileRead: boolean
  allowLocalFileWrite: boolean
  allowShellExec: boolean
  allowMcpServers: boolean
  allowExtensionHooks: boolean
  allowAtFileExpansion: boolean
  allowLocalWorkerDispatch: boolean
  allowBotHomeMemoryRead: boolean
  allowPublicWeb: boolean
  canPassToOwner: boolean
  disallowedTools: readonly string[]
  /** When non-null (e.g. UCP leased runs), ONLY these exact tool names are permitted. */
  allowedTools: readonly string[] | null
  /** Scoped UCP resource ID when running a UCP turn; null for standard chat turns. */
  ucpResourceId: string | null
  /** The bot-to-bot discussion this turn belongs to, which has a confined session of its own. */
  discussionId?: string
  /** The one People conversation a turn for someone else belongs to and may act in. A connector's and a
   *  commerce turn have none. */
  memberConversationId?: ConversationId
  /** The turn may hand work to peer Bots there. Only a person's own request may: a turn another Bot
   *  started does not, so work never chains onward. */
  allowPeerBotCalls?: true
  /** Files the turn creates or edits inside `cwd`, its conversation's own folder, need no approval. */
  allowConversationFolderEdits?: true
  /** Whether the person asking is trusted right now to have ordinary commands run without approval,
   *  as their requests start without it. Absent where the Bot asks for commands. */
  runsTrustedCommands?: () => boolean
  allowedCapabilities: readonly string[]
  /** Value for `items.acts_for_accounts` (`null` for owner requests, `[requester]` for non-owner). */
  actsForAccounts: readonly AccountId[] | null
  /** Value for `BotConversationActsFor` / `BotItemAddInput.actsFor`. */
  actsFor: readonly BotRequestAsker[]
}>

export type SessionLaunchConfig = {
  cwd: string
  enableMcpServers?: boolean
  enableExtensionHooks?: boolean
  enableAtFileExpansion?: boolean
  tools?: readonly string[]
  permissionMode?: string
}

export type ConfinedSessionLaunchConfig = Readonly<{
  cwd: string
  enableMcpServers: boolean
  enableExtensionHooks: boolean
  enableAtFileExpansion: boolean
  tools: readonly string[]
  permissionMode: string
}>

function safeSandboxConversationDirName(conversationId: string): string {
  const cleaned = conversationId.replace(/[^A-Za-z0-9_-]/g, '_')
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid conversationId for non-owner sandbox directory.')
  }
  return cleaned
}

/** Computes and verifies a path-traversal-safe per-conversation sandbox directory. */
export function resolveConversationSandboxCwd(
  conversationId: string,
  sandboxRoot?: string
): string {
  const root = resolve(sandboxRoot ?? conversationSharedFoldersRoot())
  const dirName = safeSandboxConversationDirName(conversationId)
  const target = resolve(root, dirName)
  if (!isAbsolute(target) || (target !== root && !target.startsWith(`${root}${sep}`))) {
    throw new Error('Resolved sandbox cwd escapes sandbox root.')
  }
  return target
}

/**
 * Resolves the immutable per-turn execution policy solely from `frozen_identity`.
 * Fail-closed: owner mode requires BOTH `requester_account_id === owner_account_id`
 * AND `is_owner_request === true`.
 */
export function resolveTurnToolPolicy(
  frozenIdentity: AgentRunFrozenIdentity,
  options: NonOwnerPolicyOptions = {}
): ResolvedTurnToolPolicy {
  const isUcpTurn = isUcpTriggerKind(frozenIdentity.trigger_kind)
  // The other person's Bot drives a discussion, so no run of one is ever its owner's command.
  const isDiscussion = Boolean(frozenIdentity.discussion ?? frozenIdentity.discussion_report)
  const isOwnerRequest =
    !isUcpTurn &&
    !isDiscussion &&
    frozenIdentity.requester_account_id === frozenIdentity.owner_account_id &&
    frozenIdentity.is_owner_request === true

  const sandboxScopeId =
    isUcpTurn && frozenIdentity.ucp_resource_id
      ? `ucp_${frozenIdentity.ucp_resource_id}`
      : frozenIdentity.conversation_id
  const sandboxCwd = resolveConversationSandboxCwd(sandboxScopeId, options.sandboxRoot)

  if (isOwnerRequest) {
    return Object.freeze({
      isOwnerRequest: true,
      confined: false,
      requesterAccountId: frozenIdentity.requester_account_id,
      ownerAccountId: frozenIdentity.owner_account_id,
      cwd: options.ownerCwd ?? sandboxCwd,
      allowLocalFileRead: true,
      allowLocalFileWrite: true,
      allowShellExec: true,
      allowMcpServers: true,
      allowExtensionHooks: true,
      allowAtFileExpansion: true,
      allowLocalWorkerDispatch: true,
      allowBotHomeMemoryRead: true,
      allowPublicWeb: true,
      canPassToOwner: true,
      disallowedTools: Object.freeze([]),
      allowedTools: null,
      ucpResourceId: null,
      allowedCapabilities: Object.freeze(['owner_full']),
      actsForAccounts: null,
      actsFor: OWNER_ACTS_FOR
    })
  }

  const toolsCutOff = isUcpTurn || hardensNonOwnerTurns()
  const discussionId = frozenIdentity.discussion?.delegation_id
  const allowPublicWeb = !isUcpTurn && options.allowPublicWeb !== false
  const allowBotHomeMemoryRead =
    !isUcpTurn && options.memoryScope === 'conversation_and_memory_summary'
  const canPassToOwner = !isUcpTurn && frozenIdentity.is_requester_owner_contact === true
  const allowedTools = isUcpTurn
    ? Object.freeze(
        frozenIdentity.trigger_kind === 'ucp_ask'
          ? [...UCP_READONLY_ALLOWED_TOOLS]
          : [...UCP_SCOPED_ALLOWED_TOOLS]
      )
    : null
  const allowedCapabilities = isUcpTurn
    ? [
        'ucp_resource_scoped',
        'needs_owner_approval',
        ...(frozenIdentity.trigger_kind === 'ucp_ask' ? ['ucp_read_only'] : ['ucp_transact_scoped'])
      ]
    : [
        'chat_read_scoped',
        'delegation_ask_back',
        'needs_owner_approval',
        ...(allowPublicWeb ? ['public_web_search', 'public_web_fetch'] : []),
        ...(canPassToOwner ? ['pass_to_owner'] : [])
      ]
  const requesterName = frozenIdentity.requester_display_name.trim() || undefined
  const { isTrustedRequester } = options
  const askedByPerson =
    !discussionId && !frozenIdentity.from_bot_id && frozenIdentity.trigger_kind !== 'delegation'

  return Object.freeze({
    isOwnerRequest: false,
    confined: true,
    requesterAccountId: frozenIdentity.requester_account_id,
    ownerAccountId: frozenIdentity.owner_account_id,
    cwd: sandboxCwd,
    allowLocalFileRead: !toolsCutOff,
    allowLocalFileWrite: !toolsCutOff,
    allowShellExec: !toolsCutOff,
    allowMcpServers: !toolsCutOff,
    allowExtensionHooks: !toolsCutOff,
    // A CLI expands these before the model reads the message, so the model never gets to decide.
    allowAtFileExpansion: false,
    // The host answers no worker start from a turn held to someone else.
    allowLocalWorkerDispatch: false,
    allowBotHomeMemoryRead,
    allowPublicWeb,
    canPassToOwner,
    disallowedTools: Object.freeze(toolsCutOff ? [...NON_OWNER_DISALLOWED_TOOLS] : []),
    allowedTools,
    ucpResourceId: isUcpTurn ? (frozenIdentity.ucp_resource_id ?? null) : null,
    ...(discussionId ? { discussionId } : {}),
    ...(toolsCutOff
      ? {}
      : {
          memberConversationId: frozenIdentity.conversation_id,
          ...(askedByPerson ? { allowPeerBotCalls: true as const } : {}),
          ...(options.editsWithoutAsking ? { allowConversationFolderEdits: true as const } : {}),
          ...(options.runsCommandsWithoutAsking && isTrustedRequester
            ? {
                runsTrustedCommands: () =>
                  isTrustedRequester(frozenIdentity.bot_id, frozenIdentity.requester_account_id)
              }
            : {})
        }),
    allowedCapabilities: Object.freeze(allowedCapabilities),
    actsForAccounts: Object.freeze([frozenIdentity.requester_account_id]),
    actsFor: Object.freeze([
      Object.freeze({
        kind: 'person' as const,
        source: 'knotport' as const,
        userId: frozenIdentity.requester_account_id,
        ...(requesterName ? { name: requesterName } : {}),
        workspaceId: null,
        role: 'member' as const,
        viaAccount: frozenIdentity.requester_account_id
      })
    ])
  })
}

/** Returns true if a tool name is blocked under a policy that cuts tools off. */
export function isToolBlockedByPolicy(toolName: string, policy: ResolvedTurnToolPolicy): boolean {
  if (!enforcesToolConfinement(policy)) {
    return false
  }
  const normalized = toolName
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_')
  if (!normalized) {
    return true
  }
  if (policy.allowedTools !== null) {
    return !policy.allowedTools.includes(normalized)
  }
  return isDisallowedLocalTool(normalized)
}

/** Filters an agent tool list according to the resolved policy. */
export function filterToolsForPolicy(
  tools: readonly string[],
  policy: ResolvedTurnToolPolicy
): readonly string[] {
  if (!enforcesToolConfinement(policy)) {
    return Object.freeze([...tools])
  }
  return Object.freeze(tools.filter((tool) => !isToolBlockedByPolicy(tool, policy)))
}

/** Detects `@file` / `@/path` / `@../path` / `@~/path` expansion tokens in untrusted text. */
export function hasAtFileExpansion(text: string): boolean {
  AT_FILE_EXPANSION_PATTERN.lastIndex = 0
  return AT_FILE_EXPANSION_PATTERN.test(text)
}

/**
 * Neutralizes `@file` path expansion tokens when `policy.allowAtFileExpansion === false`.
 * Preserves normal `@Name` mentions while preventing CLI agents from expanding local file paths.
 */
export function sanitizePromptForToolPolicy(text: string, policy: ResolvedTurnToolPolicy): string {
  if (policy.allowAtFileExpansion) {
    return text
  }
  AT_FILE_EXPANSION_PATTERN.lastIndex = 0
  return text.replace(AT_FILE_EXPANSION_PATTERN, '$1[blocked-file-ref]')
}

/** Applies the frozen policy onto a session launch config before process spawn. */
export function applyToolPolicyToSessionLaunch(
  base: SessionLaunchConfig,
  policy: ResolvedTurnToolPolicy
): ConfinedSessionLaunchConfig {
  if (!enforcesToolConfinement(policy)) {
    return Object.freeze({
      cwd: policy.confined ? policy.cwd : base.cwd,
      enableMcpServers: base.enableMcpServers ?? true,
      enableExtensionHooks: base.enableExtensionHooks ?? true,
      enableAtFileExpansion: policy.allowAtFileExpansion && (base.enableAtFileExpansion ?? true),
      tools: Object.freeze([...(base.tools ?? [])]),
      permissionMode: base.permissionMode ?? 'default'
    })
  }
  return Object.freeze({
    cwd: policy.cwd,
    enableMcpServers: false,
    enableExtensionHooks: false,
    enableAtFileExpansion: false,
    tools: filterToolsForPolicy(base.tools ?? [], policy),
    permissionMode: 'restricted_non_owner'
  })
}
