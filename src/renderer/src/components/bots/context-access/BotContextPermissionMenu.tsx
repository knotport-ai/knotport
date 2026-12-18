import { ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  BOT_CONNECTOR_PERMISSION_MODES,
  type BotConnectorPermissionMode
} from '../../../../../shared/context-adapters/types'

export function BotContextPermissionMenu({
  connectorName,
  value,
  onChange,
  disabled,
  saving
}: {
  connectorName: string
  value: BotConnectorPermissionMode
  onChange: (mode: BotConnectorPermissionMode) => void
  disabled: boolean
  saving: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const labels = {
    off: t('bots.contextAccess.mode.off', 'Off'),
    read: t('bots.contextAccess.mode.read', 'Read'),
    ask_on_write: t('bots.contextAccess.mode.askOnWrite', 'Ask on write'),
    auto_write: t('bots.contextAccess.mode.autoWrite', 'Auto write')
  }
  const hints = {
    off: t('bots.contextAccess.menu.off', 'Block reading and writing.'),
    read: t('bots.contextAccess.menu.read', 'Search and read only.'),
    ask_on_write: t('bots.contextAccess.menu.askOnWrite', 'Ask before making changes.'),
    auto_write: t('bots.contextAccess.menu.autoWrite', 'Make changes without asking.')
  }
  const name = t('bots.contextAccess.permissionGroupLabel', '{{name}} permission', {
    name: connectorName
  })
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={disabled || saving}>
        <button
          type="button"
          aria-busy={saving}
          aria-label={`${name}, ${labels[value]}`}
          className="inline-flex min-h-[30px] min-w-[78px] shrink-0 items-center justify-between gap-2 rounded-[9px] bg-foreground/5 px-2.5 text-settings-body font-medium hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 data-[state=open]:bg-foreground/10 @max-[400px]/access:min-w-[69px] @max-[400px]/access:gap-1 @max-[400px]/access:px-2"
        >
          {labels[value]}
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={12}
        aria-label={name}
        surface="tonal"
        className="w-[246px] max-w-[calc(100vw-24px)]"
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const mode = BOT_CONNECTOR_PERMISSION_MODES.find((item) => item === next)
            if (!disabled && !saving && mode && mode !== value) {
              onChange(mode)
            }
          }}
        >
          {BOT_CONNECTOR_PERMISSION_MODES.map((mode) => (
            <DropdownMenuRadioItem
              key={mode}
              value={mode}
              textValue={labels[mode]}
              indicator="trailing-check"
              disabled={disabled || saving}
              className="min-h-[50px]"
            >
              <span className="flex flex-col gap-px">
                <span className="text-[13px] leading-[18px] font-medium">{labels[mode]}</span>
                <span className="text-settings-detail leading-4 text-muted-foreground">
                  {hints[mode]}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
