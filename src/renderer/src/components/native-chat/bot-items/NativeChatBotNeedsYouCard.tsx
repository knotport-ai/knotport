import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { openBotItem } from '@/components/bots/items/bot-item-open'
import { useRevealedBotItemUid } from '@/lib/agent-session/open/bot-link-item-target'
import { cn } from '@/lib/class-names'
import type { NativeChatBotAskedItem } from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

export function NativeChatBotNeedsYouCards({
  items
}: {
  items: readonly NativeChatBotAskedItem[]
}): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const revealed = useRevealedBotItemUid(owner?.sessionId)
  const bot = useBotForWorkspace(owner?.worktreeId ?? null)
  if (!bot) {
    return null
  }
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => (
        <NativeChatBotNeedsYouCard
          key={item.questionId ?? item.uid}
          item={item}
          revealed={revealed}
          onOpen={() => openBotItem(bot, item.uid)}
        />
      ))}
    </div>
  )
}

export function NativeChatBotNeedsYouCard({
  item,
  revealed,
  onOpen
}: {
  item: NativeChatBotAskedItem
  revealed?: string | null
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-bot-needs-you=""
      data-revealed-bot-item={item.uid === revealed ? '' : undefined}
      data-owner-action-intent={item.intent ?? 'legacy'}
      className="flex items-start gap-2 py-1"
    >
      <span
        className={cn(
          'mt-0.5 shrink-0 rounded-full px-1.5 py-px text-xs font-medium',
          item.uid === revealed
            ? 'bg-agent-question/20 text-chat-foreground-strong'
            : 'bg-agent-question/6 text-agent-question-text'
        )}
      >
        {item.intent
          ? botItemOwnerActionLabel(item.intent, t)
          : t('components.native-chat.needsYou.tag', 'Needs you')}
      </span>
      <p className="line-clamp-2 min-w-0 grow whitespace-pre-line text-sm text-chat-foreground-strong [overflow-wrap:anywhere]">
        {item.question}
      </p>
      <Button type="button" size="xs" variant="outline" className="shrink-0" onClick={onOpen}>
        {t('components.native-chat.needsYou.open', 'Open')}
      </Button>
    </div>
  )
}
