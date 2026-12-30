// A chat's Bots tab, the same in a People DM and a Group: the owner's bots here, who may mention each
// one, and which model each answers on in this chat.
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import type {
  ConversationId,
  GroupBotMemberView
} from '../../../../../shared/conversations/chat-view'
import { ConversationBotRow, type BotMentionSwitchState } from './ConversationBotRow'
import type { ConversationBotAudience } from './ConversationBotPolicyEditor'

export function ConversationBotSettingsPanel({
  conversationId,
  audience,
  members,
  notice,
  switchStateOf
}: {
  /** None before a DM's first message makes its conversation. */
  conversationId: ConversationId | null
  audience: ConversationBotAudience
  /** The owner's own active bots in this chat. */
  members: readonly GroupBotMemberView[]
  /** A line under the subtitle, such as why the switches can't turn on. */
  notice?: string
  switchStateOf: (member: GroupBotMemberView) => BotMentionSwitchState
}): React.JSX.Element {
  const t = useTranslate()
  const allBots = useBots()
  const [expandedBotId, setExpandedBotId] = useState<string | null>(null)
  const title = t('conversations.botSettings.title', 'Bot settings')
  return (
    <section
      aria-label={title}
      data-conversation-bot-settings={audience.kind}
      className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto scroll-stable py-3 pr-2 pl-3.5"
    >
      <header className="flex flex-col gap-0.5 px-0.5">
        <h2 className="text-sm leading-[18px] font-semibold text-foreground">{title}</h2>
        <p className="text-xs leading-4 text-muted-foreground">
          {audience.kind === 'direct'
            ? t(
                'conversations.botSettings.subtitleDirect',
                'Which bots {{name}} can mention, and the model each uses here.',
                { name: audience.peerName }
              )
            : t(
                'conversations.botSettings.subtitleGroup',
                'Which bots members can mention, and the model each uses here.'
              )}
        </p>
        {notice ? <p className="pt-1 text-xs leading-4 text-muted-foreground">{notice}</p> : null}
      </header>
      {conversationId && members.length > 0 ? (
        <div className="-ml-1.5 flex flex-col gap-0.5">
          {members.map((member) => (
            <ConversationBotRow
              key={member.botId}
              conversationId={conversationId}
              member={member}
              localBot={allBots.find((bot) => bot.id === member.botId)}
              audience={audience}
              switchState={switchStateOf(member)}
              expanded={expandedBotId === member.botId}
              onToggleExpanded={() =>
                setExpandedBotId((open) => (open === member.botId ? null : member.botId))
              }
            />
          ))}
        </div>
      ) : (
        <p className="px-0.5 text-xs leading-4 text-muted-foreground">
          {t('conversations.botSettings.empty', 'None of your bots are in this chat yet.')}
        </p>
      )}
    </section>
  )
}
