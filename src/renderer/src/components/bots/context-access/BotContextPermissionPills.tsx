import type React from 'react'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsSegmentedControl'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  BOT_CONNECTOR_PERMISSION_MODES,
  type BotConnectorPermissionMode
} from '../../../../../shared/context-adapters/types'

export type BotContextPermissionPillsProps = {
  connectorName: string
  value: BotConnectorPermissionMode
  onChange: (mode: BotConnectorPermissionMode) => void
  disabled?: boolean
  showDescription?: boolean
  className?: string
}

export function BotContextPermissionPills({
  connectorName,
  value,
  onChange,
  disabled = false,
  showDescription = true,
  className
}: BotContextPermissionPillsProps): React.JSX.Element {
  const t = useTranslate()

  const labels: Record<BotConnectorPermissionMode, string> = {
    off: t('bots.contextAccess.mode.off', 'Off'),
    read: t('bots.contextAccess.mode.read', 'Read'),
    ask_on_write: t('bots.contextAccess.mode.askOnWrite', 'Ask on write'),
    auto_write: t('bots.contextAccess.mode.autoWrite', 'Auto write')
  }

  const descriptions: Record<BotConnectorPermissionMode, string> = {
    off: t('bots.contextAccess.description.off', 'Bot cannot read or write this source.'),
    read: t(
      'bots.contextAccess.description.read',
      'Bot can search and read context; all writes are blocked.'
    ),
    ask_on_write: t(
      'bots.contextAccess.description.askOnWrite',
      'Bot can read freely and asks for your approval before writing.'
    ),
    auto_write: t(
      'bots.contextAccess.description.autoWrite',
      'Bot can read and execute writes automatically on your turns.'
    )
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <SettingsSegmentedControl
        size="sm"
        equalWidth
        wrap
        ariaLabel={t('bots.contextAccess.permissionGroupLabel', '{{name}} permission', {
          name: connectorName
        })}
        disabled={disabled}
        value={value}
        onChange={(mode) => {
          if (mode !== value) {
            onChange(mode)
          }
        }}
        options={BOT_CONNECTOR_PERMISSION_MODES.map((mode) => ({
          value: mode,
          label: labels[mode]
        }))}
      />
      {showDescription ? (
        <p className="text-2xs leading-4 text-badge-neutral">{descriptions[value]}</p>
      ) : null}
    </div>
  )
}
