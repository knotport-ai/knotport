import { Pencil } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useResendAction } from './native-chat-resend-context'

export function NativeChatResendAction({
  messageId,
  menu = false
}: {
  messageId: string | null
  menu?: boolean
}) {
  const action = useResendAction(messageId)
  const t = useTranslate()
  if (!action) {
    return null
  }
  const label = t('components.native-chat.resend.action', 'Edit and resend')
  if (menu) {
    return (
      <DropdownMenuItem disabled={action.disabled} onSelect={action.start}>
        <Pencil />
        {label}
      </DropdownMenuItem>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-disabled={action.disabled}
          onClick={action.disabled ? undefined : action.start}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-accent hover:text-accent-foreground aria-disabled:opacity-60"
        >
          <Pencil className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={5} variant="borderless">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
