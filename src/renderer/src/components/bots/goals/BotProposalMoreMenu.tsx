// The answers a proposal keeps behind ···. Both change what comes after it, so each says how in a line.
import type { Ref } from 'react'
import { Ellipsis } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'

function AnswerItem({
  label,
  line,
  disabled,
  onSelect
}: {
  label: string
  line: string
  disabled: boolean
  onSelect: () => void
}): React.JSX.Element {
  return (
    <DropdownMenuItem className="items-start" disabled={disabled} onSelect={onSelect}>
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        <span className="block text-xs whitespace-normal text-muted-foreground">{line}</span>
      </span>
    </DropdownMenuItem>
  )
}

export function BotProposalMoreMenu({
  ref,
  disabled,
  onDraftNextTime,
  onLessLikeThis
}: {
  /** Its ··· button. */
  ref?: Ref<HTMLButtonElement>
  /** The button and, in a menu already open, each answer. */
  disabled: boolean
  /** Null once its draft is ready: there is nothing left to start. */
  onDraftNextTime: (() => void) | null
  onLessLikeThis: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const more = t('bots.items.row.more', 'More')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={ref}
          variant="ghost-muted-disclosure"
          size="icon-xs"
          disabled={disabled}
          aria-label={more}
          title={more}
        >
          <Ellipsis className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={12}
        surface="tonal"
        variant="borderless"
        className="w-[272px]"
      >
        {onDraftNextTime ? (
          <AnswerItem
            label={t('bots.goals.draftNextTime', 'Start & auto-draft next time')}
            line={t(
              'bots.goals.draftNextTimeLine',
              'Starts this now, and pre-builds drafts in a worktree for future matches'
            )}
            disabled={disabled}
            onSelect={onDraftNextTime}
          />
        ) : null}
        <AnswerItem
          label={t('bots.goals.lessLikeThis', 'Less like this')}
          line={t('bots.goals.lessLikeThisLine', 'Show fewer proposals on this topic')}
          disabled={disabled}
          onSelect={onLessLikeThis}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
