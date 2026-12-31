import { useId } from 'react'
import { Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Toggle, toggleVariants } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import {
  isReadOnlySessionOptionValue,
  type SessionOptionDescriptor,
  type SessionOptionSelectChoice,
  type SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  nativeChatSessionChoiceLabel,
  nativeChatSessionChoiceShortLabel,
  nativeChatSessionOptionActionLabel,
  nativeChatSessionOptionDisabledReason,
  nativeChatSessionOptionLabel
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import { NativeChatSessionSpeedButton } from './NativeChatSessionSpeedButton'
import { speedButtonTiers } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-speed-tiers'
import { NativeChatEffortDock, NativeChatUltracodeToggle } from './NativeChatEffortControl'
import {
  hasSwitchableUltracodeDescriptor,
  isEffortLevelsDescriptor,
  isSwitchableEffortDescriptor,
  isVisibleSessionOptionRow
} from './native-chat-effort-levels'

type SessionOptionPartProps = {
  /** The current model's options, in display order. */
  options: readonly SessionOptionDescriptor[]
  /** Each pending descriptor holds only its own controls. */
  pendingIds: ReadonlySet<string>
  onSet: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
}
type SessionOptionActionProps = {
  /** A value-less action; it has nothing to show in place, so it closes the picker. */
  onAction: (descriptor: SessionOptionDescriptor) => void
}

const isBooleanFast = (descriptor: SessionOptionDescriptor): boolean =>
  descriptor.kind.type === 'boolean' && descriptor.id === 'fastMode'

/** Fast on an agent that never reports whether it is on: a command that flips it. */
const isFastCommand = (descriptor: SessionOptionDescriptor): boolean =>
  descriptor.id === 'fastMode' && descriptor.action?.type === 'toggle-command'

/** Speed is one chip in the card's header: Fast on/off, the command that flips it, or a tier list. */
const isSpeedChip = (descriptor: SessionOptionDescriptor): boolean =>
  descriptor.settable &&
  (isFastCommand(descriptor) ||
    (!descriptor.action && (isBooleanFast(descriptor) || speedButtonTiers(descriptor) !== null)))

/** The option the effort slider sets; a second level-like option stays a row of its own. */
const effortDockDescriptor = (
  options: readonly SessionOptionDescriptor[]
): SessionOptionDescriptor | undefined =>
  options.find((option) => isSwitchableEffortDescriptor(option)) ??
  options.find(isEffortLevelsDescriptor)

function LevelSegment(props: {
  optionId: string
  choice: SessionOptionSelectChoice
}): React.JSX.Element {
  const { optionId, choice } = props
  const detailId = useId()
  const label = nativeChatSessionChoiceLabel(choice, say, optionId)
  const shortLabel = nativeChatSessionChoiceShortLabel(choice, say, optionId)
  // What the segment's text leaves out: the full name behind an abbreviation, and the description.
  const detail = [label === shortLabel ? null : label, choice.description].filter(Boolean).join(' ')
  // A choice with its own short text keeps its full label as the name, not only as a description.
  const name = choice.shortLabel ? label : undefined
  if (!detail) {
    return <ToggleGroupItem value={choice.value}>{shortLabel}</ToggleGroupItem>
  }
  return (
    <Tooltip>
      {/* Wrap the tooltip trigger so its data-state cannot replace the segment’s on/off state. */}
      <TooltipTrigger asChild>
        <span className="inline-flex">
          {/* Link the full description directly; the tooltip links only its wrapper while open. */}
          <ToggleGroupItem value={choice.value} aria-label={name} aria-describedby={detailId}>
            {shortLabel}
          </ToggleGroupItem>
          <span id={detailId} className="sr-only">
            {detail}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <div>{label}</div>
        {choice.description ? <div>{choice.description}</div> : null}
      </TooltipContent>
    </Tooltip>
  )
}

function SpeedChip({
  descriptor,
  onSet,
  onAction
}: {
  descriptor: SessionOptionDescriptor
  onSet: (value: SessionOptionValue) => void
  onAction: () => void
}): React.JSX.Element | null {
  const speed = speedButtonTiers(descriptor)
  if (isFastCommand(descriptor)) {
    return (
      // A plain button: nothing says whether Fast is on, so it claims no pressed state.
      <button
        type="button"
        aria-label={nativeChatSessionOptionActionLabel(descriptor, say)}
        className={cn(toggleVariants({ variant: 'chip-ink', size: 'pill' }))}
        onClick={onAction}
      >
        <Zap className="size-3" />
        {say('fast')}
      </button>
    )
  }
  if (descriptor.kind.type === 'boolean') {
    return (
      <Toggle
        variant="chip-ink"
        size="pill"
        pressed={descriptor.kind.currentValue}
        onPressedChange={onSet}
      >
        <Zap className="size-3" />
        {say('fast')}
      </Toggle>
    )
  }
  return speed ? (
    <NativeChatSessionSpeedButton
      label={say('speed')}
      standard={speed.standard}
      tiers={speed.tiers}
      current={descriptor.kind.currentValue}
      disabled={!descriptor.settable}
      onSet={onSet}
    />
  ) : null
}

/** Ultracode and speed, for the right end of the model card's header. */
export function NativeChatSessionOptionChips({
  options,
  pendingIds,
  onSet,
  onAction
}: SessionOptionPartProps & SessionOptionActionProps): React.JSX.Element | null {
  const effort = effortDockDescriptor(options)
  const ultracode = effort && hasSwitchableUltracodeDescriptor(effort) ? effort : undefined
  const speeds = options.filter(isSpeedChip)
  if (!ultracode && speeds.length === 0) {
    return null
  }
  return (
    <>
      {ultracode ? (
        <NativeChatUltracodeToggle
          descriptor={ultracode}
          busy={pendingIds.has(ultracode.id)}
          onSet={(value) => onSet(ultracode, value)}
        />
      ) : null}
      {speeds.map((descriptor) => (
        <NativeChatSessionOptionWriteGroup
          key={descriptor.id}
          busy={pendingIds.has(descriptor.id)}
          className="shrink-0"
        >
          <div data-option-id={descriptor.id} className="flex">
            <SpeedChip
              descriptor={descriptor}
              onSet={(value) => onSet(descriptor, value)}
              onAction={() => onAction(descriptor)}
            />
          </div>
        </NativeChatSessionOptionWriteGroup>
      ))}
    </>
  )
}

/** The effort slider for whichever model is shown, in place even when that model has no levels. */
export function NativeChatSessionEffortDock({
  options,
  pendingIds,
  inactive,
  loading,
  onSet
}: SessionOptionPartProps & { inactive?: boolean; loading?: boolean }): React.JSX.Element {
  const descriptor = effortDockDescriptor(options)
  return (
    <NativeChatEffortDock
      descriptor={descriptor}
      busy={descriptor !== undefined && pendingIds.has(descriptor.id)}
      inactive={inactive}
      loading={loading}
      onSet={(value) => {
        if (descriptor) {
          onSet(descriptor, value)
        }
      }}
    />
  )
}

function OptionRow({
  descriptor,
  onSet,
  onAction
}: {
  descriptor: SessionOptionDescriptor
  onSet: (value: SessionOptionValue) => void
  onAction: () => void
}): React.JSX.Element {
  const labelId = useId()
  const label = nativeChatSessionOptionLabel(descriptor, say)
  const off = !descriptor.settable
  if (descriptor.action?.type === 'toggle-command') {
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={off}
        className="w-full justify-start"
        onClick={onAction}
      >
        {nativeChatSessionOptionActionLabel(descriptor, say)}
      </Button>
    )
  }
  if (descriptor.action) {
    return (
      <div className="flex min-h-7 items-center justify-between gap-3 pl-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Button type="button" variant="ghost" size="xs" disabled={off} onClick={onAction}>
          {nativeChatSessionOptionActionLabel(descriptor, say)}
        </Button>
      </div>
    )
  }
  if (descriptor.kind.type === 'boolean') {
    return (
      <label className="flex min-h-7 items-center justify-between gap-3 px-2 text-xs text-muted-foreground">
        {label}
        <Switch checked={descriptor.kind.currentValue} disabled={off} onCheckedChange={onSet} />
      </label>
    )
  }
  const current = descriptor.kind.currentValue
  const only = descriptor.kind.choices[0]
  if (only && isReadOnlySessionOptionValue(descriptor)) {
    return (
      <div className="flex min-h-7 items-center justify-between gap-3 px-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-foreground">
          {nativeChatSessionChoiceLabel(only, say, descriptor.id)}
        </span>
      </div>
    )
  }
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-2">
      <span id={labelId} className="text-xs text-muted-foreground">
        {label}
      </span>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="xs"
        spacing={0.5}
        role="radiogroup"
        aria-labelledby={labelId}
        value={current ?? ''}
        disabled={off}
        onValueChange={(value) => {
          // Radix reports a press on the level in use as an empty value; it is still a press.
          const pressed = value || current
          if (pressed) {
            onSet(pressed)
          }
        }}
        // Why -ml-2: a wrapped group lines its first label up under the row's.
        className="-ml-2 flex-wrap"
      >
        {descriptor.kind.choices.map((choice) => (
          <LevelSegment key={choice.value} optionId={descriptor.id} choice={choice} />
        ))}
      </ToggleGroup>
    </div>
  )
}

/** Options with no place in the header or the effort slider, as rows under the model list. */
export function NativeChatSessionOptionRows({
  options,
  shownReason,
  pendingIds,
  onSet,
  onAction
}: SessionOptionPartProps &
  SessionOptionActionProps & {
    /** A reason the picker already shows, so a row does not repeat it. */
    shownReason: string | null
  }): React.JSX.Element | null {
  const effort = effortDockDescriptor(options)
  const rows = options.filter(
    (option) => option !== effort && !isSpeedChip(option) && isVisibleSessionOptionRow(option)
  )
  if (rows.length === 0) {
    return null
  }
  return (
    <div className="scrollbar-sleek flex max-h-28 shrink-0 flex-col gap-0.5 overflow-y-auto scroll-stable p-1">
      {rows.map((descriptor) => {
        const reason = descriptor.settable
          ? null
          : nativeChatSessionOptionDisabledReason(descriptor.disabledReason, say)
        return (
          <NativeChatSessionOptionWriteGroup
            key={descriptor.id}
            busy={pendingIds.has(descriptor.id)}
          >
            <div data-option-id={descriptor.id}>
              <OptionRow
                descriptor={descriptor}
                onSet={(value) => onSet(descriptor, value)}
                onAction={() => onAction(descriptor)}
              />
              {reason && reason !== shownReason ? (
                <div className="px-2 pb-1 text-2xs text-muted-foreground">{reason}</div>
              ) : null}
            </div>
          </NativeChatSessionOptionWriteGroup>
        )
      })}
    </div>
  )
}
