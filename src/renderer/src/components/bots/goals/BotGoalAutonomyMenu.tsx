// How far a goal may go on its own. Going down applies at once; going up says what it allows first,
// in the same menu.
import { useState } from 'react'
import { Check, ChevronDown, ChevronLeft } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  GOAL_ALLOWED_ACTIONS,
  GOAL_AUTONOMY,
  type GoalAllowedAction,
  type GoalAutonomy
} from '../../../../../shared/bots/bot-goals'
import type { GoalView } from '../../../../../shared/bots/bot-goal-views'
import { allowedActionName, autonomyLine, autonomyName, goalDate } from './bot-goal-copy'

/** Ticked for a goal that never had any: the two that stay inside Knotport. */
const FIRST_ACTIONS: readonly GoalAllowedAction[] = ['item_manage', 'memory_write']

export type GoalAutonomyChoice = { autonomy: GoalAutonomy; allowedActions?: GoalAllowedAction[] }

export function BotGoalAutonomyMenu({
  goal,
  disabled = false,
  onChange,
  initialRaise = null
}: {
  goal: GoalView
  disabled?: boolean
  onChange: (choice: GoalAutonomyChoice) => void
  /** Opens on that step, for a fixture. */
  initialRaise?: GoalAutonomy | null
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(initialRaise !== null)
  const [raising, setRaising] = useState<GoalAutonomy | null>(initialRaise)
  const [actions, setActions] = useState<readonly GoalAllowedAction[]>(FIRST_ACTIONS)
  const name = autonomyName(goal.autonomy, t)
  const from = goal.now.chosenFrom
  const pick = (next: GoalAutonomy): void => {
    const raises = GOAL_AUTONOMY.indexOf(next) > GOAL_AUTONOMY.indexOf(goal.autonomy)
    // Picking the last tier again edits what it may do.
    if (raises || (next === 'auto_safe' && next === goal.autonomy)) {
      setActions(goal.allowedActions.length > 0 ? goal.allowedActions : FIRST_ACTIONS)
      setRaising(next)
      return
    }
    setOpen(false)
    if (next !== goal.autonomy) {
      onChange({ autonomy: next })
    }
  }
  const allow = (): void => {
    if (raising) {
      onChange({
        autonomy: raising,
        ...(raising === 'auto_safe' ? { allowedActions: [...actions] } : {})
      })
    }
  }
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setRaising(null)
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t('bots.goals.autonomy.label', 'What this goal may do: {{name}}', { name })}
          className="inline-flex h-[22px] max-w-full min-w-0 items-center gap-0.5 rounded-[6px] bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] px-1.5 text-xs whitespace-nowrap text-foreground transition-colors outline-none hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)] focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 data-[state=open]:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]"
        >
          <span className="truncate">{name}</span>
          {from !== null ? (
            <span className="truncate text-muted-foreground">
              {t('bots.goals.autonomy.from', '· from {{date}}', { date: goalDate(from) })}
            </span>
          ) : null}
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" surface="tonal" variant="borderless" className="w-[272px]">
        {raising === null ? (
          GOAL_AUTONOMY.map((tier) => (
            <DropdownMenuItem
              key={tier}
              className="items-start"
              aria-current={tier === goal.autonomy ? 'true' : undefined}
              onSelect={(event) => {
                event.preventDefault()
                pick(tier)
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="block">{autonomyName(tier, t)}</span>
                <span className="block text-xs whitespace-normal text-muted-foreground">
                  {autonomyLine(tier, t)}
                </span>
              </span>
              {tier === goal.autonomy ? <Check className="mt-0.5 size-3.5 shrink-0" /> : null}
            </DropdownMenuItem>
          ))
        ) : (
          <>
            <div className="px-2 py-1.5 text-[13px]">
              <span className="block font-medium text-foreground">{autonomyName(raising, t)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {raising === 'prep'
                  ? t(
                      'bots.goals.autonomy.raisePrep',
                      'It may prepare draft pull requests, changes and replies before you ask. Nothing is merged or sent without you.'
                    )
                  : t(
                      'bots.goals.autonomy.raiseAuto',
                      'It may prepare drafts, and take the steps ticked here without asking. Merging and sending always wait for you.'
                    )}
              </span>
            </div>
            {raising === 'auto_safe'
              ? GOAL_ALLOWED_ACTIONS.map((action) => (
                  <DropdownMenuCheckboxItem
                    key={action}
                    checked={actions.includes(action)}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      setActions(
                        checked === true
                          ? [...actions, action]
                          : actions.filter((entry) => entry !== action)
                      )
                    }
                  >
                    {allowedActionName(action, t)}
                  </DropdownMenuCheckboxItem>
                ))
              : null}
            <DropdownMenuItem
              disabled={raising === 'auto_safe' && actions.length === 0}
              onSelect={allow}
            >
              <Check className="size-3.5" />
              <span className="font-medium">
                {goal.now.calibrating
                  ? t('bots.goals.autonomy.allowLater', 'Allow once its first week ends')
                  : t('bots.goals.autonomy.allow', 'Allow')}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault()
                setRaising(null)
              }}
            >
              <ChevronLeft className="size-3.5" />
              {t('bots.goals.back', 'Back')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
