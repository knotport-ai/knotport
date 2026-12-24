import { BellMinus, BellRing } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'

/** Mutes a bot or a chat on every device: no notifications, and nothing in it counts as unread. */
export function MuteMenuItem({
  muted,
  disabled = false,
  onToggle
}: {
  muted: boolean
  disabled?: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ContextMenuItem disabled={disabled} onSelect={onToggle} data-mute-menu-item="">
      {muted ? <BellRing className="size-3.5" /> : <BellMinus className="size-3.5" />}
      {muted ? t('sidebar.mute.unmute', 'Unmute') : t('sidebar.mute.mute', 'Mute')}
    </ContextMenuItem>
  )
}
