// One of the owner's bots in a chat's Bots tab: whether the others here may mention it, and (opened)
// which model it answers on in this chat.
import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  ConversationId,
  GroupBotMemberView
} from '../../../../../shared/conversations/chat-view'
import {
  renderDirectBotAvatar,
  resolveRemoteBotAvatarSrc
} from '../../people/ContactChatSystemNotice'
import { policySummary } from './conversation-bot-policy-model'
import {
  ConversationBotPolicyEditor,
  type ConversationBotAudience
} from './ConversationBotPolicyEditor'
import { useBotMentionAccess } from './use-bot-mention-access'
import { useConversationBotPolicy } from './use-conversation-bot-policy'

/** Whether the switch may change, and why not when it is a private bot. */
export type BotMentionSwitchState = { disabled: boolean; hint?: string }

export function ConversationBotRow({
  conversationId,
  member,
  localBot,
  audience,
  switchState,
  expanded,
  onToggleExpanded
}: {
  conversationId: ConversationId
  member: GroupBotMemberView
  /** The bot's own record, on this computer or a paired one; none when it isn't listed here. */
  localBot: Bot | undefined
  audience: ConversationBotAudience
  switchState: BotMentionSwitchState
  expanded: boolean
  onToggleExpanded: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const editorId = useId()
  const hintId = useId()
  const access = useBotMentionAccess(conversationId, member.botId)
  const policy = useConversationBotPolicy(localBot, conversationId)
  const shared = member.mentionableBy === 'members'
  const name = member.displayName
  // The pick also applies to the owner's own mentions, so a bot others can't mention still shows
  // one it was given; the quiet Bot default shows only beside a bot the others can mention.
  const summary =
    localBot && policy.status === 'ready' && (shared || policy.policy.mode !== 'inherit')
      ? policySummary(policy.policy, t)
      : null
  const switchLabel =
    audience.kind === 'direct'
      ? t('people.sidebar.allowBotMentions', 'Allow {{person}} to mention {{bot}}', {
          person: audience.peerName,
          bot: name
        })
      : t('conversations.botSettings.allowMembers', 'Allow members to mention {{bot}}', {
          bot: name
        })
  return (
    <div
      data-conversation-bot-row={member.botId}
      data-expanded={expanded ? '' : undefined}
      className={cn(
        'rounded-lg px-2 py-1.5 transition-colors',
        expanded ? 'bg-foreground/[0.035]' : null
      )}
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2">
        <button
          type="button"
          disabled={!localBot}
          aria-expanded={localBot ? expanded : undefined}
          aria-controls={expanded ? editorId : undefined}
          onClick={onToggleExpanded}
          className="-my-1 -ml-1 flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md py-1 pl-1 text-left outline-none focus-visible:bg-accent/60"
        >
          <span className={cn('flex shrink-0', shared ? null : 'opacity-50 grayscale')}>
            {renderDirectBotAvatar(localBot, resolveRemoteBotAvatarSrc(member, localBot), name)}
          </span>
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm font-medium',
              shared ? 'text-foreground' : 'text-muted-foreground'
            )}
            title={name}
          >
            {name}
          </span>
          {summary ? (
            <span
              data-conversation-bot-summary=""
              className="inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              {summary}
              <ChevronDown
                aria-hidden
                className={cn('size-3 transition-transform', expanded ? 'rotate-180' : null)}
              />
            </span>
          ) : null}
        </button>
        {switchState.hint ? (
          <span id={hintId} className="shrink-0 text-2xs text-muted-foreground">
            {switchState.hint}
          </span>
        ) : null}
        <Switch
          checked={shared}
          aria-label={switchLabel}
          aria-describedby={switchState.hint ? hintId : undefined}
          disabled={switchState.disabled}
          aria-disabled={access.saving || switchState.disabled}
          pending={access.saving ? 'saving' : undefined}
          onCheckedChange={(allow) => {
            if (!switchState.disabled) {
              void access.change(allow)
            }
          }}
        />
      </div>
      {access.failed ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t('people.sidebar.botAccessFailed', 'Couldn’t update access for {{bot}}. Try again.', {
            bot: name
          })}
        </p>
      ) : null}
      {expanded && localBot ? (
        <ConversationBotPolicyEditor
          id={editorId}
          bot={localBot}
          state={policy}
          audience={audience}
        />
      ) : null}
    </div>
  )
}
