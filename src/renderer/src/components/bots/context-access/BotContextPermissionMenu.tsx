import { ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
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
  saving,
  label,
  refused,
  quiet = false
}: {
  connectorName: string
  value: BotConnectorPermissionMode
  onChange: (mode: BotConnectorPermissionMode) => void
  disabled: boolean
  saving: boolean
  /** Names whose access this is where a page lists many; the bot's own panel has only one. */
  label?: string
  /** Modes that can't be picked here, each with why. */
  refused?: Partial<Record<BotConnectorPermissionMode, string>>
  /** No fill at rest, and its chevron ends on the line's edge, for a line of a list. */
  quiet?: boolean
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
  const name =
    label ??
    t('bots.contextAccess.botAccessFor', 'Bot access for {{name}}', {
      name: connectorName
    })
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={disabled || saving}>
        <button
          type="button"
          aria-busy={saving}
          aria-label={`${name}, ${labels[value]}`}
          className={cn(
            'inline-flex min-h-[30px] max-w-full items-center gap-1 rounded-[9px] px-2 text-left text-settings-body font-medium whitespace-nowrap hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 data-[state=open]:bg-foreground/10',
            quiet ? '-mr-2' : 'bg-foreground/5'
          )}
        >
          {labels[value]}
          <ChevronDown
            aria-hidden
            className={cn('size-3.5 shrink-0 text-muted-foreground', quiet && '-mr-[3px]')}
          />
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
            if (!disabled && !saving && mode && mode !== value && !refused?.[mode]) {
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
              disabled={disabled || saving || refused?.[mode] !== undefined}
              className="min-h-[50px]"
            >
              <span className="flex flex-col gap-px">
                <span className="text-[13px] leading-[18px] font-medium">{labels[mode]}</span>
                <span className="text-settings-detail leading-4 text-muted-foreground">
                  {refused?.[mode] ?? hints[mode]}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
