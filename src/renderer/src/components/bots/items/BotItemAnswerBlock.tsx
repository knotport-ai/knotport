import { Check, MessageSquareText } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { BotItemOwnerAvatar } from './BotItemActivityCard'

/** Mirrors carry words without an author. Only a verified viewer event earns the viewer's face. */
export function BotItemAnswerBlock({
  viewer = false,
  children
}: {
  viewer?: boolean
  children: React.ReactNode
}) {
  const t = useTranslate()
  return (
    <div
      role="status"
      data-item-answer=""
      className="mt-2 rounded-[10px] bg-[#f1f1f1] px-3 py-2.5 text-[13px] leading-5 font-normal text-foreground [overflow-wrap:anywhere] dark:bg-[#303030]"
    >
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium">
        {viewer ? (
          <BotItemOwnerAvatar className="size-4 shrink-0 text-xs" />
        ) : (
          <MessageSquareText className="size-3.5" aria-hidden />
        )}
        {viewer ? t('bots.items.activity.you', 'You') : t('bots.items.decision.reply', 'Reply')}
        <span className="ml-auto inline-flex items-center gap-1 font-normal text-muted-foreground">
          <Check className="size-3.5" aria-hidden />
          {t('sharedTask.answered', 'Answered')}
        </span>
      </div>
      {children}
    </div>
  )
}
