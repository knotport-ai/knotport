import { useState } from 'react'
import { Plus } from 'lucide-react'
import { LazyBotGroupMembersDialog } from '@/components/bots/lazy-bot-dialogs'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function SetupGuideNewGroupButton({
  compact = false
}: {
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        type="button"
        size={compact ? 'toolbar' : 'sm'}
        variant={compact ? 'outline' : 'default'}
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden="true" className="size-3.5" />
        {t('quickTips.groups.newGroupButton', 'New Group')}
      </Button>
      {open ? <LazyBotGroupMembersDialog onClose={() => setOpen(false)} /> : null}
    </>
  )
}
