import type { AccountId } from '../../../shared/conversations/people'
import type {
  ConversationScopeInfo,
  ConversationScopeKind
} from '../../../shared/conversations/conversation-scope-types'
import type {
  BotId,
  BotMemberSpeakingModeView,
  BotMentionableByView,
  ChatChangedEvent,
  ChatHistoryPage,
  ChatResult,
  ChatSnapshot,
  ClientMessageId,
  ConversationId,
  EditMessageArgs,
  DelegationId,
  DirectConversationView,
  GroupConversationView,
  GroupHistoryPage,
  GroupInvitePreviewView,
  GroupInviteView,
  GroupSpeakingModeView,
  MessageMentionView,
  MessageReaderView,
  MessageView,
  RetryMessageArgs,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type {
  PrivateCopilotChangedEvent,
  PrivateCopilotConversationConfig,
  PrivateCopilotSnapshot,
  PrivateCopilotTask
} from '../../../shared/conversations/private-copilot'
import type {
  DelegationDetailView,
  DelegationPurpose,
  DelegationSenderInput,
  DelegationState,
  DelegationTargetInput,
  DelegationView
} from '../../../shared/conversations/delegation-wire'
import type { DiscussionEventView } from '../../../shared/conversations/discussion'

/** Direct 1:1 and unified group People messaging over the local per-account SQLite store and `/v2/chat/*` sync stream. */
/** `expectedVersion` is the discussion's own version. */
type DiscussionControlArgs = { delegationId: DelegationId; expectedVersion?: number }

export type ChatApi = {
  snapshot: () => Promise<ChatSnapshot>
  refreshBotDirectory: (args: { expectedAccountId: AccountId; manual: boolean }) => Promise<boolean>
  /** Moves this account's bots here from an offline computer. True once it is done or needs a sign-in. */
  rebindBots: (args: {
    expectedAccountId: AccountId
    replaceUnreadableKey: boolean
  }) => Promise<boolean>
  onChanged: (callback: (event: ChatChangedEvent) => void) => () => void
  open: (args: {
    person: AccountId
    expectedAccountId?: AccountId
  }) => Promise<ChatResult<DirectConversationView>>
  history: (args: {
    conversationId: ConversationId
    beforeSequence?: number | null
    limit?: number
  }) => Promise<ChatResult<ChatHistoryPage>>
  groupHistory: (args: {
    conversationId: ConversationId
    beforeSequence?: number | null
    limit?: number
  }) => Promise<ChatResult<GroupHistoryPage>>
  send: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    clientId: ClientMessageId
    text: string
    mentions?: readonly MessageMentionView[]
    metadata?: Record<string, unknown>
  }) => Promise<ChatResult<MessageView>>
  retry: (args: RetryMessageArgs) => Promise<ChatResult<MessageView>>
  discard: (args: { clientId: ClientMessageId }) => Promise<ChatResult<void>>
  editMessage: (args: EditMessageArgs) => Promise<ChatResult<void>>
  /** Deletes a sent message for everyone; allowed for its sender, or any message for a group owner. */
  deleteMessage: (args: {
    conversationId: ConversationId
    messageId: ServerMessageId
  }) => Promise<ChatResult<void>>
  markRead: (args: {
    conversationId: ConversationId
    sequence: number
  }) => Promise<ChatResult<void>>
  /** Stops a bot's run; allowed for who asked for it, the bot's owner, and a group's owner or admins. */
  cancelAgentRun: (args: {
    conversationId: ConversationId
    runId: string
  }) => Promise<ChatResult<void>>
  createGroup: (args: {
    title: string
    speakingMode?: GroupSpeakingModeView
    memberAccountIds?: readonly AccountId[]
    botMembers?: readonly {
      botId: BotId
      displayName: string
      agentKind: string
      avatarSeed?: string
      mentionableBy?: BotMentionableByView
      speakingMode?: BotMemberSpeakingModeView
    }[]
    folderWorkspaceId?: string | null
  }) => Promise<ChatResult<GroupConversationView>>
  updateGroup: (args: {
    conversationId: ConversationId
    title?: string
    speakingMode?: GroupSpeakingModeView
    groupAvatarAsset?: string | null
  }) => Promise<ChatResult<GroupConversationView>>
  addGroupMembers: (args: {
    conversationId: ConversationId
    memberAccountIds: readonly AccountId[]
  }) => Promise<ChatResult<GroupConversationView>>
  removeGroupMember: (args: {
    conversationId: ConversationId
    accountId: AccountId | 'me'
  }) => Promise<ChatResult<{ removed: boolean; conversation: GroupConversationView | null }>>
  leaveGroup: (args: {
    conversationId: ConversationId
  }) => Promise<ChatResult<{ removed: boolean; conversation: GroupConversationView | null }>>
  transferGroupOwner: (args: {
    conversationId: ConversationId
    accountId: AccountId
    role?: 'owner' | 'admin' | 'member'
  }) => Promise<ChatResult<GroupConversationView>>
  closeGroup: (args: {
    conversationId: ConversationId
  }) => Promise<ChatResult<GroupConversationView>>
  createGroupInvite: (args: {
    conversationId: ConversationId
    expiresInSeconds?: number
    maxUses?: number
  }) => Promise<ChatResult<GroupInviteView>>
  listGroupInvites: (args: {
    conversationId: ConversationId
  }) => Promise<ChatResult<GroupInviteView[]>>
  revokeGroupInvite: (args: {
    conversationId: ConversationId
    inviteId: string
  }) => Promise<ChatResult<GroupInviteView>>
  previewGroupInvite: (args: { token: string }) => Promise<ChatResult<GroupInvitePreviewView>>
  acceptGroupInvite: (args: { token: string }) => Promise<ChatResult<GroupConversationView>>
  inviteGroupBot: (args: {
    conversationId: ConversationId
    botId: BotId
    mentionableBy?: BotMentionableByView
    speakingMode?: BotMemberSpeakingModeView
  }) => Promise<ChatResult<GroupConversationView>>
  updateGroupBot: (args: {
    conversationId: ConversationId
    botId: BotId
    mentionableBy?: BotMentionableByView
    speakingMode?: BotMemberSpeakingModeView
  }) => Promise<ChatResult<GroupConversationView>>
  removeGroupBot: (args: {
    conversationId: ConversationId
    botId: BotId
  }) => Promise<ChatResult<GroupConversationView>>
  requestGroupBot: (args: {
    conversationId: ConversationId
    targetAccountId: AccountId
  }) => Promise<ChatResult<void>>
  listMessageReaders: (args: {
    conversationId: ConversationId
    messageId: ServerMessageId
    limit?: number
  }) => Promise<ChatResult<{ total: number; readers: MessageReaderView[] }>>
  listDelegations: (args: {
    conversationId: ConversationId
    state?: 'open' | 'settled' | 'all'
    limit?: number
  }) => Promise<ChatResult<DelegationView[]>>
  getDelegation: (args: { delegationId: DelegationId }) => Promise<ChatResult<DelegationDetailView>>
  createDelegation: (args: {
    conversationId: ConversationId
    from?: DelegationSenderInput
    to: DelegationTargetInput
    purpose: DelegationPurpose
    subject: string
    details?: string
    passToOwner?: boolean
    replyToMessageId?: ServerMessageId | null
  }) => Promise<
    ChatResult<{ delegation: DelegationView; message: MessageView | null; runId?: string }>
  >
  acceptDelegation: (args: {
    delegationId: DelegationId
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  askBackDelegation: (args: {
    delegationId: DelegationId
    questionText: string
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  answerDelegation: (args: {
    delegationId: DelegationId
    answerText: string
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  commentDelegation: (args: {
    delegationId: DelegationId
    text: string
  }) => Promise<ChatResult<DelegationView>>
  completeDelegation: (args: {
    delegationId: DelegationId
    resultText?: string | null
    resultAttachmentIds?: readonly string[]
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  declineDelegation: (args: {
    delegationId: DelegationId
    reason?: string | null
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  passToPersonDelegation: (args: {
    delegationId: DelegationId
    note?: string | null
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  failDelegation: (args: {
    delegationId: DelegationId
    reason?: string | null
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  withdrawDelegation: (args: {
    delegationId: DelegationId
    expectedFromState?: DelegationState
    expectedVersion?: number
  }) => Promise<ChatResult<DelegationView>>
  pauseDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  resumeDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  extendDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  approveDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  closeDiscussion: (
    args: DiscussionControlArgs & { outcome: 'concluded' | 'stopped'; resultText: string }
  ) => Promise<ChatResult<DelegationView>>
  listDiscussionEvents: (args: {
    delegationId: DelegationId
  }) => Promise<ChatResult<DiscussionEventView[]>>
  ensureScope: (args: {
    accountId: string
    kind: ConversationScopeKind
    scopeId: string
    title?: string
  }) => Promise<ConversationScopeInfo>
  privateCopilotSnapshot: () => Promise<PrivateCopilotSnapshot>
  onPrivateCopilotChanged: (callback: (event: PrivateCopilotChangedEvent) => void) => () => void
  privateCopilotSetConfig: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    enabled?: boolean
    paused?: boolean
    preferredBotId?: BotId | null
  }) => Promise<
    { ok: true; config: PrivateCopilotConversationConfig } | { ok: false; error: string }
  >
  privateCopilotDismissSuggestion: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
  }) => Promise<{ ok: true; dismissed: boolean } | { ok: false; error: string }>
  privateCopilotDismissAllSuggestions: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }) => Promise<{ ok: true; dismissedCount: number } | { ok: false; error: string }>
  privateCopilotSaveTask: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    title?: string
    scope?: string
    botId?: BotId
  }) => Promise<{ ok: true; task: PrivateCopilotTask } | { ok: false; error: string }>
  privateCopilotDelegateTask: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    targetBotId: BotId
    scope: string
    activeModel?: string | null
  }) => Promise<{ ok: true; task: PrivateCopilotTask } | { ok: false; error: string }>
  privateCopilotCancelTask: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    taskId: string
    reason?: string
  }) => Promise<{ ok: true; canceled: boolean } | { ok: false; error: string }>
  privateCopilotMarkNotificationsRead: (args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }) => Promise<{ ok: true; updated: boolean } | { ok: false; error: string }>
}
