import { Fragment, useId, useLayoutEffect, useRef } from 'react'
import { Zap } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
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
import { NativeChatEffortControl } from './NativeChatEffortControl'
import {
  hasSwitchableUltracodeDescriptor,
  isEffortLevelsDescriptor,
  isSwitchableEffortDescriptor,
  isVisibleSessionOptionRow
} from './native-chat-effort-levels'

type NativeChatSessionOptionRowsProps = {
  /** The current model's options, in display order. */
  options: readonly SessionOptionDescriptor[]
  /** A reason already shown above the list, so a row does not repeat it. */
  shownReason: string | null
  /** Each pending descriptor holds only its own controls. */
  pendingIds: ReadonlySet<string>
  onSet: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  /** A value-less action; it has nothing to show in place, so it closes the picker. */
  onAction: (descriptor: SessionOptionDescriptor) => void
  /** False when the caller already separates these rows from what sits above them. */
  divided?: boolean
  /** Settings grids provide their own inset and spacing; inline puts levels, unlabeled, left of the rest on one line. */
  layout?: 'menu' | 'settings' | 'inline'
  /** In a picker, keep levels above permissions and place the chips beside Apply. */
  inlinePart?: 'levels' | 'chips'
}

/** Speed renders as one chip (Fast on/off, or a tier list), so it shares the effort row. */
const isSpeedChip = (descriptor: SessionOptionDescriptor): boolean =>
  !descriptor.action &&
  descriptor.settable &&
  ((descriptor.kind.type === 'boolean' && descriptor.id === 'fastMode') ||
    speedButtonTiers(descriptor) !== null)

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

function OptionRow(props: {
  descriptor: SessionOptionDescriptor
  layout: 'menu' | 'settings' | 'inline'
  /** Kept from an earlier model in this visit; the current one does not offer it. */
  gone: boolean
  onSet: (value: SessionOptionValue) => void
  onAction: () => void
}): React.JSX.Element {
  const { descriptor, layout, gone, onSet, onAction } = props
  const labelId = useId()
  const label = nativeChatSessionOptionLabel(descriptor, say)
  const off = gone || !descriptor.settable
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
      <div
        className={cn(
          'flex min-h-7 items-center justify-between gap-3',
          layout === 'menu' && 'pl-2'
        )}
      >
        <span className="text-xs text-muted-foreground">{label}</span>
        <Button type="button" variant="ghost" size="xs" disabled={off} onClick={onAction}>
          {nativeChatSessionOptionActionLabel(descriptor, say)}
        </Button>
      </div>
    )
  }
  // Every agent's speed is one button: Fast on/off for two modes, a list for more.
  const speed = speedButtonTiers(descriptor)
  const speedButton =
    descriptor.kind.type === 'boolean' && descriptor.id === 'fastMode' ? (
      <Toggle
        variant="chip"
        size="xs"
        pressed={!gone && descriptor.kind.currentValue}
        disabled={off}
        onPressedChange={onSet}
      >
        <Zap className="size-3" />
        {say('fast')}
      </Toggle>
    ) : speed && descriptor.kind.type === 'select' ? (
      <NativeChatSessionSpeedButton
        label={say('speed')}
        standard={speed.standard}
        tiers={speed.tiers}
        current={gone ? undefined : descriptor.kind.currentValue}
        disabled={off}
        onSet={onSet}
      />
    ) : null
  // Speed always renders as a chip in the effort row's slot.
  if (speedButton) {
    return speedButton
  }
  if (descriptor.kind.type === 'boolean') {
    return (
      <label
        className={cn(
          'flex min-h-7 items-center justify-between gap-3 text-xs text-muted-foreground',
          layout === 'menu' && 'px-2'
        )}
      >
        {label}
        <Switch
          checked={!gone && descriptor.kind.currentValue}
          disabled={off}
          onCheckedChange={onSet}
        />
      </label>
    )
  }
  const current = descriptor.kind.currentValue
  const only = descriptor.kind.choices[0]
  if (only && isReadOnlySessionOptionValue(descriptor)) {
    // A row kept from the previous model names no value under this one, as a switched-off row.
    return (
      <div
        className={cn(
          'flex min-h-7 items-center justify-between gap-3 text-xs',
          layout === 'menu' && 'px-2'
        )}
      >
        <span className="text-muted-foreground">{label}</span>
        {gone ? null : (
          <span className="text-foreground">
            {nativeChatSessionChoiceLabel(only, say, descriptor.id)}
          </span>
        )}
      </div>
    )
  }
  return (
    <div
      className={cn(
        'flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1',
        layout === 'menu' && 'pl-2'
      )}
    >
      <span id={labelId} className="text-xs text-muted-foreground">
        {label}
      </span>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="xs"
        density={layout === 'inline' ? 'compact' : 'default'}
        spacing={0.5}
        role="radiogroup"
        aria-labelledby={labelId}
        value={gone ? '' : (current ?? '')}
        disabled={off}
        onValueChange={(value) => {
          // Radix reports a press on the level in use as an empty value; it is still a press.
          const pressed = value || current
          if (pressed) {
            onSet(pressed)
          }
        }}
        // Why -ml-2: a wrapped group lines its first label up under the row's.
        className={cn('flex-wrap', layout !== 'inline' && '-ml-2')}
      >
        {descriptor.kind.choices.map((choice) => (
          <LevelSegment key={choice.value} optionId={descriptor.id} choice={choice} />
        ))}
      </ToggleGroup>
    </div>
  )
}

export function NativeChatSessionOptionRows({
  options,
  shownReason,
  pendingIds,
  onSet,
  onAction,
  divided = true,
  inlinePart,
  layout = 'menu'
}: NativeChatSessionOptionRowsProps): React.JSX.Element | null {
  const rows = options.filter(isVisibleSessionOptionRow)
  const switchableEffortRows =
    inlinePart === 'chips' ? [] : rows.filter((row) => isSwitchableEffortDescriptor(row))
  const ultracodeEffortRows = rows.filter((row) => hasSwitchableUltracodeDescriptor(row))
  const footerRows =
    layout === 'inline'
      ? rows.filter((row) => !isEffortLevelsDescriptor(row))
      : rows.filter(isSpeedChip)
  const restRows =
    layout === 'inline'
      ? []
      : rows.filter((row) => !isEffortLevelsDescriptor(row) && !isSpeedChip(row))
  const hasChips =
    inlinePart !== 'levels' && (ultracodeEffortRows.length > 0 || footerRows.length > 0)
  const hasFooter = switchableEffortRows.length > 0 || hasChips
  const isEmpty = !hasFooter && restRows.length === 0

  const frame = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (isEmpty) {
      return
    }
    const frameElement = frame.current
    const contentElement = content.current
    if (!frameElement || !contentElement) {
      return
    }
    const publish = (): void => {
      frameElement.style.setProperty('--option-rows-height', `${contentElement.offsetHeight}px`)
    }
    publish()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(publish)
    observer.observe(contentElement)
    return () => observer.disconnect()
  }, [isEmpty])

  if (isEmpty) {
    return null
  }

  const unshownReason = (descriptor: SessionOptionDescriptor): string | null => {
    const reason = nativeChatSessionOptionDisabledReason(descriptor.disabledReason, say)
    return reason && !descriptor.settable && reason !== shownReason ? reason : null
  }
  const reasonLine = (reason: string | null, key?: string): React.ReactNode =>
    reason ? (
      <div key={key} className="px-2 pb-1 text-2xs text-muted-foreground">
        {reason}
      </div>
    ) : null
  const reasonRow = (descriptor: SessionOptionDescriptor): React.ReactNode =>
    reasonLine(unshownReason(descriptor))
  const renderEffort = (
    descriptor: SessionOptionDescriptor,
    part: 'slider' | 'ultracode'
  ): React.ReactNode => (
    <NativeChatEffortControl
      descriptor={descriptor}
      gone={false}
      busy={pendingIds.has(descriptor.id)}
      reason={nativeChatSessionOptionDisabledReason(descriptor.disabledReason, say)}
      part={part}
      onSet={(value) => onSet(descriptor, value)}
    />
  )
  const renderRow = (descriptor: SessionOptionDescriptor, chip = false): React.ReactNode => (
    <NativeChatSessionOptionWriteGroup
      key={descriptor.id}
      busy={pendingIds.has(descriptor.id)}
      className={cn(chip && 'shrink-0')}
    >
      <div data-option-id={descriptor.id}>
        <OptionRow
          descriptor={descriptor}
          layout={chip ? 'inline' : layout}
          gone={false}
          onSet={(value) => onSet(descriptor, value)}
          onAction={() => onAction(descriptor)}
        />
        {chip ? null : reasonRow(descriptor)}
      </div>
    </NativeChatSessionOptionWriteGroup>
  )

  // Wraps instead of overlapping: when levels and chips don't fit one line, the chips move under the levels.
  const footer = (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1.5',
        layout === 'inline' && divided && 'border-t border-border',
        layout === 'menu' && 'min-h-7 px-1'
      )}
    >
      {switchableEffortRows.map((descriptor) => (
        <div key={descriptor.id} data-option-id={descriptor.id} className="contents">
          {renderEffort(descriptor, 'slider')}
        </div>
      ))}
      {hasChips ? (
        <div
          className={cn(
            'flex items-center gap-1.5',
            inlinePart === 'chips' ? 'flex-wrap' : 'ml-auto shrink-0'
          )}
        >
          {ultracodeEffortRows.map((descriptor) => (
            <Fragment key={`${descriptor.id}:ultracode`}>
              {renderEffort(descriptor, 'ultracode')}
            </Fragment>
          ))}
          {footerRows.map((descriptor) => renderRow(descriptor, true))}
        </div>
      ) : null}
    </div>
  )
  if (inlinePart) {
    return footer
  }
  return (
    <div
      ref={frame}
      className="h-(--option-rows-height) shrink-0 overflow-clip [overflow-clip-margin:4px] transition-[height] duration-150 ease-out motion-reduce:transition-none"
    >
      <div ref={content}>
        {layout === 'inline' ? (
          footer
        ) : (
          <div className={cn(divided && 'border-t border-border', layout === 'menu' && 'p-1')}>
            <div
              className={cn(
                'flex flex-col',
                layout === 'menu' && 'gap-0.5',
                layout === 'settings' && 'gap-2.5'
              )}
            >
              {hasFooter ? (
                <div>
                  {footer}
                  {[
                    ...new Set(
                      [...switchableEffortRows, ...ultracodeEffortRows, ...footerRows].map(
                        unshownReason
                      )
                    )
                  ].map((reason) => reasonLine(reason, reason ?? ''))}
                </div>
              ) : null}
              {restRows.map((descriptor) => renderRow(descriptor))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
