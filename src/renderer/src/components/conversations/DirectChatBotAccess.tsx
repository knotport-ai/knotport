import { useId, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ConversationId,
  DirectConversationView,
  GroupBotMemberView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotPanelSectionHeader } from '../bots/BotPanelSection'
import { getChatClientStore } from '../people/chat-client-store'
import { renderDirectBotAvatar, resolveRemoteBotAvatarSrc } from '../people/ContactChatSystemNotice'

export function DirectChatBotAccess({
  accountId,
  conversation,
  personName,
  agentsAllowed
}: {
  accountId: AccountId
  conversation: DirectConversationView
  personName: string
  agentsAllowed: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const bots = conversation.botMembers?.filter(
    (bot) => bot.membershipState === 'active' && bot.ownerAccountId === accountId
  )
  if (!bots?.length || !conversation.peerActive) {
    return null
  }
  const title = t('people.sidebar.botAccess', 'Bot access')
  return (
    <section aria-label={title} className="shrink-0">
      <BotPanelSectionHeader title={title} />
      <p className="mb-1 px-2 text-xs text-muted-foreground">
        {agentsAllowed
          ? t(
              'people.sidebar.botAccessHint',
              'Choose which bots {{person}} can mention in this chat.',
              {
                person: personName
              }
            )
          : t(
              'people.sidebar.agentAccessOff',
              '“Use my agents” is off for this contact. You can still revoke access here.'
            )}
      </p>
      {bots.map((bot) => (
        <BotAccessRow
          key={bot.botId}
          conversationId={conversation.id}
          bot={bot}
          personName={personName}
          agentsAllowed={agentsAllowed}
        />
      ))}
    </section>
  )
}

function BotAccessRow({
  conversationId,
  bot,
  personName,
  agentsAllowed
}: {
  conversationId: ConversationId
  bot: GroupBotMemberView
  personName: string
  agentsAllowed: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const hintId = useId()
  const shared = bot.mentionableBy === 'members'
  const restricted = bot.accessScope !== 'participant_conversations'
  const disabled = !shared && (restricted || !agentsAllowed)
  const changeAccess = async (allow: boolean): Promise<void> => {
    if (saving || disabled) {
      return
    }
    setSaving(true)
    setFailed(false)
    try {
      // The chat snapshot drives both this switch and mention resolution, including changes from other devices.
      const result = await getChatClientStore().api?.updateGroupBot({
        conversationId,
        botId: bot.botId,
        mentionableBy: allow ? 'members' : 'owner'
      })
      setFailed(!result?.ok)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="px-2 py-1.5">
      <div className="flex items-center gap-2">
        {renderDirectBotAvatar(
          undefined,
          resolveRemoteBotAvatarSrc(bot, undefined),
          bot.displayName
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-medium" title={bot.displayName}>
          {bot.displayName}
        </span>
        {restricted ? (
          <span id={hintId} className="text-2xs text-muted-foreground">
            {t('people.sidebar.privateBot', 'Private bot')}
          </span>
        ) : null}
        <Switch
          checked={shared}
          aria-label={t('people.sidebar.allowBotMentions', 'Allow {{person}} to mention {{bot}}', {
            person: personName,
            bot: bot.displayName
          })}
          aria-describedby={restricted ? hintId : undefined}
          disabled={disabled}
          aria-disabled={saving || disabled}
          pending={saving ? 'saving' : undefined}
          onCheckedChange={(allow) => void changeAccess(allow)}
        />
      </div>
      {failed ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t('people.sidebar.botAccessFailed', 'Couldn’t update access for {{bot}}. Try again.', {
            bot: bot.displayName
          })}
        </p>
      ) : null}
    </div>
  )
}
