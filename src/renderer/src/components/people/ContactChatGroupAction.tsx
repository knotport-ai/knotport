import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export function ContactChatGroupAction({
  name,
  disabled,
  onCreate
}: {
  name: string
  disabled: boolean
  onCreate?: () => void
}) {
  const t = useTranslate()
  if (!onCreate) {
    return null
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="composer-icon"
          size="composer-icon"
          disabled={disabled}
          aria-label={t('people.chat.createGroupWith', 'Create group with {{name}}', { name })}
          data-contact-create-group=""
          onClick={onCreate}
        >
          <Users className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {t('people.chat.createGroup', 'Create group')}
      </TooltipContent>
    </Tooltip>
  )
}
