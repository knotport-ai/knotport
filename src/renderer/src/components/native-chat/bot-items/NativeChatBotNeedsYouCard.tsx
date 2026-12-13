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
  const t = useTranslate()
  const owner = useNativeChatVisualOwner()
  const revealed = useRevealedBotItemUid(owner?.sessionId)
  const bot = useBotForWorkspace(owner?.worktreeId ?? null)
  if (!bot) {
    return null
  }
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => (
        <div
          key={item.questionId ?? item.uid}
          data-bot-needs-you=""
          data-revealed-bot-item={item.uid === revealed ? '' : undefined}
          data-owner-action-intent={item.intent ?? 'legacy'}
          className={cn(
            'flex items-start gap-2 py-1',
            item.uid === revealed && 'rounded-sm ring-1 ring-ring'
          )}
        >
          <span className="mt-0.5 shrink-0 rounded-full bg-agent-question/[0.12] px-1.5 py-px text-xs font-medium text-agent-question-text dark:text-agent-question">
            {item.intent
              ? botItemOwnerActionLabel(item.intent, t)
              : t('components.native-chat.needsYou.tag', 'Needs you')}
          </span>
          <p className="line-clamp-2 min-w-0 grow whitespace-pre-line text-sm text-chat-foreground-strong">
            {item.question}
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="shrink-0"
            onClick={() => openBotItem(bot, item.uid)}
          >
            {t('components.native-chat.needsYou.open', 'Open')}
          </Button>
        </div>
      ))}
    </div>
  )
}
