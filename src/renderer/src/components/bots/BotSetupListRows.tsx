// One row of an ordered setup list (a bot's Fallbacks, a chat's Allowed models): its place, the agent
// with its model and effort, and controls to move or remove it; and the row that adds the next one.
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { NewTabAgentMenuModel } from '../agent/launch-menu/new-tab-agent-menu-model'
import type { BotAgent } from '../../../../shared/bot-types'
import type { BotAgentSetup } from '../../../../shared/bots/bot-agent-setup'
import { BotAgentLaunchPicker } from './BotAgentLaunchPicker'
import { listedSetup } from './bot-setup-list'

export function BotSetupListRow({
  index,
  count,
  setup,
  model,
  choices,
  worktreeId,
  disabled,
  removable = true,
  className,
  onChange,
  onMove,
  onRemove
}: {
  index: number
  count: number
  setup: BotAgentSetup
  /** The host's agent menu (`useBotAgentMenu`). */
  model: NewTabAgentMenuModel
  /** The agents this row may switch to: its own, and those no other row holds. */
  choices: readonly BotAgent[]
  worktreeId?: string
  disabled?: boolean
  /** False for a list's last row where a list must keep one. */
  removable?: boolean
  className?: string
  onChange: (setup: BotAgentSetup) => void
  onMove: (delta: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const agent = getAgentLabel(setup.agent)
  return (
    <div
      data-inset-row=""
      data-row-icon=""
      data-bot-setup-row={setup.agent}
      className={cn('flex min-w-0 items-center gap-2.5', className)}
    >
      <span
        aria-hidden
        className="flex w-4 shrink-0 justify-center text-xs tabular-nums text-muted-foreground"
      >
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <BotAgentLaunchPicker
          model={model}
          choices={choices}
          value={setup}
          worktreeId={worktreeId}
          withPermission={false}
          showChatDefaultHint={false}
          showDefaultsLink={false}
          disabled={disabled}
          onChange={(next) => onChange(listedSetup(next))}
        />
      </div>
      <span className="flex shrink-0 items-center">
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('bots.setupList.moveUp', 'Move {{agent}} up', { agent })}
          disabled={disabled || index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp />
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('bots.setupList.moveDown', 'Move {{agent}} down', { agent })}
          disabled={disabled || index === count - 1}
          onClick={() => onMove(1)}
        >
          <ArrowDown />
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('bots.setupList.remove', 'Remove {{agent}}', { agent })}
          disabled={disabled || !removable}
          onClick={onRemove}
        >
          <X />
        </Button>
      </span>
    </div>
  )
}

export function BotSetupListAddRow({
  label,
  count,
  max,
  disabled,
  className,
  onAdd
}: {
  label: string
  count: number
  max: number
  disabled?: boolean
  className?: string
  onAdd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-inset-row=""
      data-row-icon=""
      data-bot-setup-add=""
      disabled={disabled}
      onClick={onAdd}
      className={cn(
        'flex min-w-0 items-center gap-2.5 text-left text-muted-foreground transition-colors outline-none enabled:hover:bg-accent/60 enabled:hover:text-foreground focus-visible:bg-accent/60 disabled:opacity-60',
        className
      )}
    >
      <span aria-hidden className="flex w-4 shrink-0 justify-center">
        <Plus className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-xs tabular-nums">
        {t('bots.setupList.count', '{{current}} of {{max}}', { current: count, max })}
      </span>
    </button>
  )
}
