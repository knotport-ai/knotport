// The open item's place and ↑ ↓ to the previous and next item, in the outer footer strip below the comment
// box (aligned with the main chat composer's footer). An item with no box (deleted, or not read yet) renders
// the same footer strip at the bottom, so the arrows stay put.
import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { useKeepFloatingTerminalTriggerClear } from '../../floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import {
  COMPOSER_DOCK_VERTICAL_PADDING,
  COMPOSER_FOOTER_ROW_GEOMETRY
} from '../../native-chat/composer/editor/NativeChatComposerCard'
import { BOT_ITEM_BOX_INSET } from './bot-item-gutter'

export type BotItemStepDirection = 'previous' | 'next'

/** The arrow for `direction`: its attribute marks it for focus moves across a step. */
export function botItemStepArrow(
  pane: HTMLElement | null,
  direction: BotItemStepDirection
): HTMLButtonElement | null {
  return pane?.querySelector<HTMLButtonElement>(`[data-bot-item-step="${direction}"]`) ?? null
}

// Compact spacing when stepping in the narrowest touch panes.
export const BOT_ITEM_TOOL_ROW_TOUCH_FIT = 'pointer-coarse:@max-[260px]/item-pane:gap-0.5'

export function BotItemStepper({
  pane,
  place,
  loading,
  offline,
  canStep,
  onStep
}: {
  /** The item pane: it keeps focus when a focused arrow goes away. */
  pane: React.RefObject<HTMLDivElement | null>
  place: { index: number; total: number }
  /** A Closed page has been reading a while. */
  loading: boolean
  offline: boolean
  canStep: (direction: 1 | -1) => boolean
  onStep: (direction: 1 | -1, from: BotItemStepDirection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nav = useRef<HTMLDivElement | null>(null)
  const slot = useRef<HTMLSpanElement | null>(null)
  const counter = useRef<HTMLSpanElement | null>(null)
  const counterShows = useShowsWhole(slot, counter)
  const hadFocus = useRef(false)
  const focused = useRef<BotItemStepDirection | null>(null)
  const [tipPlace, setTipPlace] = useState(false)
  // An arrow that goes disabled (an end, a pending read) drops focus; the pane keeps it instead.
  useLayoutEffect(() => {
    const active = document.activeElement
    const dropped =
      active === null ||
      active === document.body ||
      (active instanceof HTMLButtonElement && active.disabled && nav.current?.contains(active))
    if (hadFocus.current && dropped) {
      hadFocus.current = false
      focused.current = null
      pane.current?.focus({ preventScroll: true })
    }
  })
  // Replaced while an arrow had focus (the box gives way to its placeholder row, or back): the same arrow
  // takes it once the replacement is in. Microtask: before any further input, so only this commit moved focus.
  useLayoutEffect(
    () => () => {
      const direction = focused.current
      if (direction) {
        queueMicrotask(() => keepArrowFocus(pane.current, direction))
      }
    },
    [pane]
  )
  const placeLabel = t('bots.items.view.placeOf', '{{index}} of {{total}}', place)
  const arrow = (direction: BotItemStepDirection): React.JSX.Element => {
    const step = direction === 'next' ? 1 : -1
    return (
      <BotItemStepArrow
        direction={direction}
        disabled={offline || !canStep(step)}
        // No room for the counter: a read shows on Next instead, the only way pages are read.
        spinner={loading && !counterShows && direction === 'next'}
        place={tipPlace ? placeLabel : null}
        onOpenTip={() => setTipPlace(!counterShows)}
        onClick={() => onStep(step, direction)}
      />
    )
  }
  return (
    <div
      ref={nav}
      role="group"
      aria-label={
        loading
          ? t('bots.items.view.loadingNext', 'Loading next item')
          : t('bots.items.view.navigation', 'Item {{index}} of {{total}}', place)
      }
      className="flex min-w-0 flex-1 items-center justify-end gap-0.5 pointer-coarse:@max-[260px]/item-pane:gap-0"
      onFocus={(event) => {
        hadFocus.current = true
        const direction = event.target.getAttribute('data-bot-item-step')
        focused.current = direction === 'next' || direction === 'previous' ? direction : null
      }}
      onBlur={(event) => {
        // Focus moved on to something; a drop to nothing (a disabled arrow) is caught above.
        if (event.relatedTarget !== null) {
          hadFocus.current = false
          focused.current = null
        }
      }}
    >
      {/* The free space left of the arrows, one line tall: a counter that doesn't fit whole wraps out of view. */}
      <span
        ref={slot}
        aria-hidden
        className="flex h-4 min-w-0 flex-1 flex-wrap items-center justify-end overflow-hidden"
      >
        <span className="h-4 w-0" />
        <span
          ref={counter}
          className="relative inline-flex h-4 items-center px-1 text-2xs whitespace-nowrap text-muted-foreground tabular-nums [text-box:trim-both_cap_alphabetic]"
        >
          {/* The place keeps its width while loading, so whether it fits never depends on the spinner. */}
          <span className={loading ? 'invisible' : undefined}>
            {t('bots.items.view.place', '{{index}} / {{total}}', place)}
          </span>
          {loading ? (
            <span className="absolute inset-0 flex items-center justify-center">
              <LoadingSpinner className="size-3" />
            </span>
          ) : null}
        </span>
      </span>
      {arrow('previous')}
      {arrow('next')}
    </div>
  )
}

function BotItemStepArrow({
  direction,
  disabled,
  spinner,
  place,
  onOpenTip,
  onClick
}: {
  direction: BotItemStepDirection
  disabled: boolean
  /** A spinner in place of the chevron. */
  spinner: boolean
  place: string | null
  onOpenTip: () => void
  onClick: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const shortcut = useShortcutKeyComboDetails(
    direction === 'next' ? 'botItem.next' : 'botItem.previous'
  )[0]
  const label =
    direction === 'next'
      ? t('bots.items.view.next', 'Next item')
      : t('bots.items.view.previous', 'Previous item')
  const Icon = direction === 'next' ? ChevronDown : ChevronUp
  return (
    <Tooltip onOpenChange={(open) => (open ? onOpenTip() : undefined)}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          data-bot-item-step={direction}
          className="size-5.5 pointer-coarse:size-7"
          disabled={disabled}
          onClick={onClick}
        >
          {spinner ? <LoadingSpinner className="size-3" /> : <Icon className="size-3" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <span className="flex items-center gap-2">
          {place ? `${label} · ${place}` : label}
          {shortcut ? <ShortcutKeyCombo {...shortcut} size="compact" /> : null}
        </span>
      </TooltipContent>
    </Tooltip>
  )
}

/** Whether `item` sits on `slot`'s first line, so it shows whole. */
function useShowsWhole(
  slot: React.RefObject<HTMLElement | null>,
  item: React.RefObject<HTMLElement | null>
): boolean {
  const [shows, setShows] = useState(true)
  useLayoutEffect(() => {
    const box = slot.current
    const node = item.current
    if (!box || !node) {
      return
    }
    const measure = (): void =>
      setShows(node.getBoundingClientRect().top - box.getBoundingClientRect().top < 1)
    measure()
    // The pane's width and the counter's digits both change what fits.
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(node)
    return () => observer.disconnect()
  }, [slot, item])
  return shows
}

function keepArrowFocus(pane: HTMLElement | null, direction: BotItemStepDirection): void {
  const active = document.activeElement
  // Only this pane's own homes (where its item's takeFocus put focus) count; another pane's choice stays.
  const dropped =
    active === null ||
    active === document.body ||
    active === pane ||
    (pane?.contains(active) === true && active.hasAttribute('data-bot-item-focus-home'))
  const arrow = botItemStepArrow(pane, direction)
  if (pane && dropped && arrow && !arrow.disabled) {
    arrow.focus()
  } else if (pane && (active === null || active === document.body)) {
    // No enabled arrow to take it (offline, say): the pane keeps Esc, the chords and typing working.
    pane.focus({ preventScroll: true })
  }
}

/** Shared outer footer strip below the item composer (matching NativeChatComposerFooter's mt-1 h-5.5 rhythm). */
export function BotItemComposerFooter({
  label,
  nav
}: {
  label?: React.ReactNode
  nav?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-bot-item-composer-footer=""
      className={`${COMPOSER_FOOTER_ROW_GEOMETRY} gap-2 px-1 text-muted-foreground`}
    >
      {label ? (
        <span
          data-bot-item-footer-number=""
          className="min-w-0 shrink truncate tabular-nums [text-box:trim-both_cap_alphabetic]"
        >
          {label}
        </span>
      ) : null}
      {nav ? <div className="flex min-w-0 flex-1 items-center justify-end">{nav}</div> : null}
    </div>
  )
}

/** Where an item has no comment box (deleted or not read yet): keeps the stepper in the same bottom footer strip. */
export function BotItemNavRow({
  nav
}: {
  nav: React.ReactNode
  plain?: boolean
}): React.JSX.Element {
  const box = useRef<HTMLDivElement | null>(null)
  // Like the comment box: the floating terminal button moves out of its way.
  useKeepFloatingTerminalTriggerClear(box)
  return (
    <div
      ref={box}
      data-bot-item-composer-column=""
      className={cn(BOT_ITEM_BOX_INSET, 'mt-auto shrink-0', COMPOSER_DOCK_VERTICAL_PADDING)}
    >
      <BotItemComposerFooter nav={nav} />
    </div>
  )
}
