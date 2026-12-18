import { CircleCheck, Forward, CornerUpRight } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { SelectionMenu } from './use-message-selection'

export function BatchMenuItems({
  menu,
  id,
  close
}: {
  menu: SelectionMenu
  id: string
  close: () => void
}) {
  const t = useTranslate()
  if (!menu.selectable(id)) {
    return null
  }
  const disabled = !menu.shareable(id)
  return (
    <>
      <DropdownMenuItem
        data-message-menu-forward=""
        disabled={disabled}
        onSelect={() => {
          close()
          menu.open('forward', id)
        }}
      >
        <Forward />
        {t('batch.forwardMenu', 'Forward…')}
      </DropdownMenuItem>
      <DropdownMenuItem
        data-message-menu-handoff=""
        disabled={disabled}
        onSelect={() => {
          close()
          menu.open('handoff', id)
        }}
      >
        <CornerUpRight />
        {t('batch.handoffMenu', 'Hand off to Agent…')}
      </DropdownMenuItem>
      <DropdownMenuItem
        data-message-menu-select=""
        onSelect={() => {
          close()
          menu.enter(id)
        }}
      >
        <CircleCheck />
        {t('batch.select', 'Select messages')}
      </DropdownMenuItem>
    </>
  )
}
