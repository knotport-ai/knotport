import React, { useRef } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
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
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])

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

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (disabled) {
      return
    }
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % BOT_CONNECTOR_PERMISSION_MODES.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex =
        (index - 1 + BOT_CONNECTOR_PERMISSION_MODES.length) % BOT_CONNECTOR_PERMISSION_MODES.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = BOT_CONNECTOR_PERMISSION_MODES.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    const nextMode = BOT_CONNECTOR_PERMISSION_MODES[nextIndex]
    onChange(nextMode)
    buttonRefs.current[nextIndex]?.focus()
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div
        role="radiogroup"
        aria-label={t('bots.contextAccess.permissionGroupLabel', '{{name}} permission', {
          name: connectorName
        })}
        className="flex flex-wrap items-stretch gap-0.5 rounded-lg bg-surface-inner p-0.5"
      >
        {BOT_CONNECTOR_PERMISSION_MODES.map((mode, index) => {
          const selected = value === mode
          return (
            <button
              key={mode}
              ref={(node) => {
                buttonRefs.current[index] = node
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              onClick={() => {
                if (!disabled && mode !== value) {
                  onChange(mode)
                }
              }}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={cn(
                'min-w-0 flex-auto wrap-anywhere rounded-md px-2 py-1 text-center text-2xs font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                selected
                  ? 'bg-background text-foreground shadow-sm dark:bg-foreground/15 dark:shadow-none'
                  : 'text-badge-neutral enabled:hover:bg-foreground/5 enabled:hover:text-foreground',
                disabled && 'cursor-not-allowed text-badge-neutral'
              )}
            >
              {labels[mode]}
            </button>
          )
        })}
      </div>
      {showDescription ? (
        <p className="text-2xs leading-4 text-badge-neutral">{descriptions[value]}</p>
      ) : null}
    </div>
  )
}
