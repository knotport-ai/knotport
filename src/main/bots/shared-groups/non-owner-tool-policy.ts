// Who a Bot turn is held to in shared groups and DMs, and what that means for its tools. The host answers
// a non-owner turn as a non-owner everywhere. Its tools are cut off only under hardening (see
// `enforcesToolConfinement`); otherwise the model decides, told who is asking.
// Derived exclusively from server-frozen `frozen_identity` (`requester_account_id !== owner_account_id`).
// Prompt text, quoted history, or tool outputs can never escalate a confined turn to owner mode.
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { OWNER_ACTS_FOR, type BotRequestAsker } from '../../../shared/bots/bot-acts-for'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import type { AccountId } from '../../../shared/conversations/people'
import { hardensNonOwnerTurns } from '../../security/ordinary-owner-authority'
import { enforcesToolConfinement } from './non-owner-confinement-enforcement'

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
  restrictOwnerToConversation?: boolean
}

export const UCP_READONLY_ALLOWED_TOOLS = ['ucp_catalog_query'] as const

export const UCP_SCOPED_ALLOWED_TOOLS = [
  'ucp_catalog_query',
  'ucp_quote_create',
  'ucp_checkout_reserve',
  'ucp_checkout_request_approval',
  'ucp_checkout_complete_mock'
] as const

const UCP_TRIGGER_KINDS: ReadonlySet<string> = new Set([
  'ucp_ask',
  'ucp_negotiation',
  'ucp_checkout',
  'ucp_checkout_approval'
])

export function isUcpTriggerKind(triggerKind: string): boolean {
  return UCP_TRIGGER_KINDS.has(triggerKind)
}

export const NON_OWNER_DISALLOWED_TOOLS = [
  'bash',
  'shell',
  'exec',
  'terminal',
  'run_command',
  'read',
  'read_file',
  'view_file',
  'write',
  'write_file',
  'edit',
  'edit_file',
  'delete_file',
  'glob',
  'grep',
  'grep_search',
  'find_by_name',
  'ls',
  'list_dir',
  'mcp',
  'extension_hooks',
  'dispatch_local_worker'
] as const

const NON_OWNER_DISALLOWED_TOOL_SET: ReadonlySet<string> = new Set(NON_OWNER_DISALLOWED_TOOLS)
const NON_OWNER_DISALLOWED_TOOL_PATTERN =
  /^(?:mcp__.*|.*(?:bash|shell|exec|terminal|read_?file|write_?file|edit_?file|delete_?file|filesystem|local_?fs|extension_?hook|worker_?start|dispatch).*)$/i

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
  const root = resolve(sandboxRoot ?? join(homedir(), '.knotport', 'shared-sandboxes'))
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
  const isOwnerRequest =
    !isUcpTurn &&
    frozenIdentity.requester_account_id === frozenIdentity.owner_account_id &&
    frozenIdentity.is_owner_request === true

  const sandboxScopeId =
    isUcpTurn && frozenIdentity.ucp_resource_id
      ? `ucp_${frozenIdentity.ucp_resource_id}`
      : options.restrictOwnerToConversation
        ? `${frozenIdentity.owner_account_id}_${frozenIdentity.conversation_id}`
        : frozenIdentity.conversation_id
  const sandboxCwd = resolveConversationSandboxCwd(sandboxScopeId, options.sandboxRoot)

  if (isOwnerRequest && !options.restrictOwnerToConversation) {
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
  // A discussion turn may know private things. Where tools are cut off, the web is too, so no request
  // carries them past the owner.
  const allowPublicWeb =
    !isUcpTurn &&
    options.allowPublicWeb !== false &&
    !(toolsCutOff && (options.restrictOwnerToConversation || discussionId))
  const allowBotHomeMemoryRead =
    !isUcpTurn &&
    !options.restrictOwnerToConversation &&
    options.memoryScope === 'conversation_and_memory_summary'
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

  return Object.freeze({
    isOwnerRequest,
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
  return (
    NON_OWNER_DISALLOWED_TOOL_SET.has(normalized) ||
    NON_OWNER_DISALLOWED_TOOL_PATTERN.test(normalized)
  )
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
