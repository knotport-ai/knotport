import { useEffect } from 'react'
import { CornerDownRight, MessageSquarePlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { BotItemWaitingLine } from '../../../../../shared/bots/bot-item-question-answers'
import {
  glowNativeChatComposer,
  useNativeChatComposerGlow
} from '../../native-chat/native-chat-composer-glow'

export function useBotItemCommentMode(scopeKey: string, question?: BotItemWaitingLine | null) {
  const t = useTranslate()
  const glowing = useNativeChatComposerGlow(scopeKey)
  const openTextQuestion = question && !question.replies ? question.id : null
  useEffect(() => {
    if (openTextQuestion) {
      glowNativeChatComposer(scopeKey)
    }
  }, [openTextQuestion, scopeKey])
  const answer = t('bots.items.ask.yourAnswer', 'Your answer…')
  return {
    glowing,
    composerMode: openTextQuestion ? 'answer-open' : question ? 'answer' : 'comment',
    label: question ? answer : t('bots.items.comment.label', 'Comment'),
    placeholder: question ? answer : t('bots.items.comment.add', 'Add a comment…'),
    submit: question
      ? t('bots.items.ask.sendOther', 'Send answer')
      : t('bots.items.comment.submit', 'Comment')
  }
}

export function BotItemCommentModeButton({
  answering,
  onToggle
}: {
  answering: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = answering
    ? t('bots.items.comment.add', 'Add a comment…')
    : t('bots.items.ask.yourAnswer', 'Your answer…')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="composer-icon"
          size="composer-icon"
          aria-label={label}
          onClick={onToggle}
        >
          {answering ? (
            <MessageSquarePlus className="size-3.5" />
          ) : (
            <CornerDownRight className="size-3.5" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
