// Presentational subcomponents for `UnifiedGroupChat`: compact top-right header, system event
// lines, pixel-aligned live agent run status / offline notices, and the strict invited-only `@`
// mention picker.
import { Lock, X } from 'lucide-react'
import { MessageSquarePlus, Users } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import {
  isBotInviteRequestMessage,
  type BotId,
  type GroupConversationView,
  type MessageView,
  type ServerMessageId
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { sharedBotRunInspection } from './shared-bot-session-inspector'
import { ChatBotWorkingRow } from '../people/ChatBotWorkingRow'
import {
  ChatBotWorkingRunList,
  type WorkingRunListSlotProps
} from '../people/ChatBotWorkingRunList'
import { StopAgentRunButton } from '../people/StopAgentRunButton'
import { formatBotOwnerBadge } from '../people/ContactChatMessageRow'
import { NativeChatSettingsButton } from '../native-chat/appearance/NativeChatSettingsButton'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { groupBotAvatarSrc, groupBotFaceSrc } from './BotGroupMosaic'
import { formatUnifiedGroupMemberCount } from './unified-group-member-count'
import { formatGroupEventText } from './unified-group-event-text'

export { formatGroupEventText }
export { UnifiedGroupMentionPicker } from './UnifiedGroupMentionPicker'

export function UnifiedGroupHeader({
  activePeopleCount,
  activeBotsCount,
  isClosed,
  privateCopilotControl,
  onCreateThread,
  onManageMembers
}: {
  activePeopleCount: number
  activeBotsCount: number
  isClosed: boolean
  privateCopilotControl?: React.ReactNode
  onCreateThread?: () => void
  onManageMembers: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <header
      data-unified-group-header=""
      className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-2 px-3 pt-1.5"
    >
      {isClosed ? (
        <span
          data-pane-side="start"
          className="pointer-events-auto mr-auto inline-flex items-center gap-1 rounded-md bg-muted/90 px-1.5 py-0.5 text-2xs font-medium text-muted-foreground backdrop-blur-sm"
        >
          <Lock className="size-2.5" />
          {t('bots.groups.closedBadge', 'Closed')}
        </span>
      ) : null}
      <div
        data-floating-chat-actions=""
        data-pane-side="end"
        className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1 rounded-lg bg-chat-canvas/85 px-1.5 py-0.5 backdrop-blur-sm"
      >
        <span
          data-unified-group-member-count=""
          className="truncate px-1 text-2xs text-muted-foreground"
        >
          {formatUnifiedGroupMemberCount(t, activePeopleCount, activeBotsCount)}
        </span>
        {privateCopilotControl}
        {onCreateThread && !isClosed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                data-unified-group-new-thread=""
                aria-label={t('bots.groups.newThreadMenu', 'New thread')}
                onClick={onCreateThread}
              >
                <MessageSquarePlus className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('bots.groups.newThreadMenu', 'New thread')}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('bots.groups.manageMembers', 'Manage members')}
              onClick={onManageMembers}
            >
              <Users className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('bots.groups.manageMembers', 'Manage members')}
          </TooltipContent>
        </Tooltip>
        <NativeChatSettingsButton variant="ghost-muted" />
      </div>
    </header>
  )
}

export type UnifiedGroupAgentRunView = {
  runId: string
  botId: BotId
  ownerAccountId: AccountId
  state: 'queued' | 'claimed' | 'working' | 'offline'
  startedAt: number | null
  stepLabel: string | null
  triggerMessageId?: ServerMessageId | null
}

export function UnifiedGroupEventLine({
  message,
  group
}: {
  message: MessageView
  group: GroupConversationView
}): React.JSX.Element | null {
  const t = useTranslate()
  if (isBotInviteRequestMessage(message)) {
    return null
  }
  const text = formatGroupEventText(message, group, t)

  if (!text.trim()) {
    return null
  }

  return (
    <div
      data-group-event-line={message.clientId}
      className="my-3 flex flex-col items-center justify-center gap-1.5 px-4 text-center text-2xs text-muted-foreground"
    >
      <span>{text}</span>
    </div>
  )
}

export function UnifiedGroupActiveRunRow({
  group,
  accountId,
  localBots,
  run,
  queueOrder,
  offlineAlign = 'default'
}: {
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
  run: UnifiedGroupAgentRunView
  queueOrder?: number
  offlineAlign?: 'default' | 'bubble' | 'right'
}): React.JSX.Element {
  const t = useTranslate()
  const botMember = group.botMembers.find((b) => b.botId === run.botId)
  const localBot = localBots.find((b) => b.id === run.botId)
  const botName = botMember?.displayName ?? localBot?.name ?? run.botId
  const ownerMember = group.members.find((m) => m.accountId === run.ownerAccountId)
  const isOwnOwner = run.ownerAccountId === accountId
  const ownerName = isOwnOwner
    ? t('people.chat.you', 'You')
    : ownerMember?.displayName || run.ownerAccountId
  const senderBadge = formatBotOwnerBadge({
    isOwnOwner,
    ownerName: ownerMember?.displayName,
    t
  })
  const avatar = localBot ? (
    <BotAvatar
      bot={localBot}
      reactiveState={run.state === 'working' ? 'working' : 'idle'}
      className="size-6 rounded-[17%] text-2xs"
    />
  ) : (
    <BotAvatarTile
      src={botMember ? groupBotAvatarSrc(botMember) : null}
      fallbackSrc={botMember ? groupBotFaceSrc(botMember) : null}
      fallback={botInitial(botName)}
      className="size-6 rounded-[17%] text-2xs"
    />
  )
  return (
    <ChatBotWorkingRow
      botId={run.botId}
      botName={botName}
      ownerName={ownerName}
      isOwnOwner={isOwnOwner}
      senderBadge={senderBadge}
      queueOrder={queueOrder}
      avatar={avatar}
      state={run.state}
      startedAt={run.startedAt}
      stepLabel={run.stepLabel}
      offlineAlign={offlineAlign}
      runId={run.runId}
      inspectBot={sharedBotRunInspection(isOwnOwner, localBot)}
      stopControl={
        <StopAgentRunButton
          run={{ conversationId: group.id, runId: run.runId }}
          botName={botName}
          quiet={run.state !== 'offline'}
          labelled={run.state !== 'offline' && isOwnOwner}
        />
      }
    />
  )
}

export function UnifiedGroupActiveRuns({
  group,
  accountId,
  localBots,
  activeRuns,
  resetKey,
  offlineAlign = 'default',
  ...slotProps
}: WorkingRunListSlotProps & {
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
  activeRuns: readonly UnifiedGroupAgentRunView[]
  resetKey?: string
  offlineAlign?: 'default' | 'bubble' | 'right'
}): React.JSX.Element | null {
  return (
    <ChatBotWorkingRunList
      {...slotProps}
      runs={activeRuns}
      resetKey={resetKey ?? group.id}
      listDataAttribute={slotProps.listDataAttribute ?? 'data-unified-group-active-runs'}
      renderRun={(run, { queueOrder }) => (
        <UnifiedGroupActiveRunRow
          group={group}
          accountId={accountId}
          localBots={localBots}
          run={run}
          queueOrder={queueOrder}
          offlineAlign={offlineAlign}
        />
      )}
    />
  )
}

export function UnifiedGroupClosedFooter({
  group
}: {
  group: GroupConversationView
}): React.JSX.Element {
  const t = useTranslate()
  const closedByMember = group.closedByAccountId
    ? group.members.find((m) => m.accountId === group.closedByAccountId)
    : undefined
  const closedByName = closedByMember?.displayName?.trim()
  return (
    <div
      data-unified-group-closed-banner=""
      className="flex items-center justify-center gap-1.5 border-t border-border/60 bg-muted/30 px-4 py-2.5 text-center text-xs text-muted-foreground"
    >
      <Lock className="size-3 shrink-0" />
      <span>
        {closedByName
          ? t(
              'bots.groups.closedFooterBy',
              'This group was closed by {{name}}. You can still read past messages.',
              { name: closedByName }
            )
          : t(
              'bots.groups.closedFooterReadOnly',
              'This group was closed. You can still read past messages.'
            )}
      </span>
    </div>
  )
}

export function UnifiedGroupReplyBanner({
  body,
  onCancel
}: {
  body: string
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-chat-quote-surface px-2.5 py-1.5 text-2xs text-chat-bubble-muted">
      <span className="min-w-0 truncate">
        {t('people.chat.replyingTo', 'Replying to')}: {body}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('people.chat.cancelReply', 'Cancel reply')}
        onClick={onCancel}
      >
        <X className="size-3" />
      </Button>
    </div>
  )
}
