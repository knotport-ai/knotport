// What the owner was asked and has answered: a quiet line per question in place of its card. Clicking
// one opens its item, which keeps the answer.
import { Check } from 'lucide-react'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { useTranslate } from '@/i18n/use-translate'
import { useRevealedBotItemUid } from '@/lib/agent-session/open/bot-link-item-target'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { useNativeChatAskedBot } from './use-native-chat-asked-bot'

export function NativeChatBotAnsweredAskRow({
  asks
}: {
  asks: NonNullable<NativeChatMessage['answeredAsks']>
}): React.JSX.Element {
  const t = useTranslate()
  const revealed = useRevealedBotItemUid(useNativeChatVisualOwner()?.sessionId)
  const botOf = useNativeChatAskedBot()
  return (
    <div className="flex flex-col gap-1.5">
      {asks.map(({ uid, ownerId, question }) => {
        const line = t('components.native-chat.botFold.answered', 'Answered {{question}}', {
          question
        })
        const bot = botOf(ownerId)
        return (
          <div
            key={`${ownerId ?? ''}\0${uid}`}
            data-native-chat-answered-ask={uid}
            data-revealed-bot-item={uid === revealed ? '' : undefined}
            className="relative"
          >
            {bot ? (
              <button
                type="button"
                aria-label={line}
                title={line}
                className="absolute -inset-x-1 inset-y-0 rounded-md hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => openBotItem(bot, uid)}
              />
            ) : null}
            <NativeChatEventRow
              icon={<Check aria-hidden className="size-3.5" />}
              className={bot ? 'pointer-events-none' : undefined}
            >
              {line}
            </NativeChatEventRow>
          </div>
        )
      })}
    </div>
  )
}
