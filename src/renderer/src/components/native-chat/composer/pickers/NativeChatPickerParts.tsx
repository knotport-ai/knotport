import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { SkillSourceKind } from '../../../../../../shared/skills/discovery/skills'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
// The `@`, `/` and `$` menus' shared pieces: the portaled listbox, an option row and a status line.
import { createPortal } from 'react-dom'
import { autoUpdate, computePosition, offset, size } from '@floating-ui/dom'
import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  OVERLAY_TIER,
  OverlayLayerContext,
  useOverlayLayerZ
} from '@/components/ui/overlay-layer-context'
import { ComposerMenuClaimContext } from '../editor/composer-float-slot'

/** The palette's width: wide enough for a command, its argument and a short description on one line. */
export const PICKER_PALETTE_WIDTH = 372
/** The `/` palette's tallest: every group of a full catalog fits, keyboard hints included. */
export const SLASH_PICKER_MAX_HEIGHT = 480
const DEFAULT_PICKER_MAX_HEIGHT = 288
/** Gap between the composer and the menu above it. */
const PICKER_OFFSET = 6
/** `.knotport-picker-fade`'s height: the strip under the last whole row where the next one fades in. */
const FADE_HEIGHT = 26

export function PickerStatus({
  busy = false,
  onRetry,
  className,
  children
}: {
  busy?: boolean
  /** Optional inline Try again action for failed pickers. */
  onRetry?: () => void
  className?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const content =
    children !== undefined && children !== null && children !== ''
      ? children
      : !busy
        ? t('emptyState.menu.noResults', 'No results')
        : null
  return (
    <div
      data-picker-row=""
      role="status"
      className={cn(
        'flex min-h-7.5 items-center justify-between gap-2 px-2.25 py-1.5 text-xs text-muted-foreground',
        className
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {busy ? <LoadingSpinner className="size-3.5" /> : null}
        {content}
      </span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 cursor-pointer text-xs font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t('emptyState.retry', 'Try again')}
        </button>
      ) : null}
    </div>
  )
}

/** Ends a scrolling list on a whole row: the last one that fits stays clear of the fade, and only the
 *  top of the next fades in under it. */
export function fitListToWholeRows(list: HTMLElement, limit: number): void {
  // Measuring at the full height clamps the scroll, so put back where the wheel left the list.
  const scrolled = list.scrollTop
  list.style.maxHeight = `${Math.max(0, limit)}px`
  if (list.scrollHeight <= list.clientHeight + 1) {
    return
  }
  const top = list.getBoundingClientRect().top - list.scrollTop
  let fit = 0
  for (const row of list.querySelectorAll<HTMLElement>('[data-picker-row], [role="option"]')) {
    const bottom = row.getBoundingClientRect().bottom - top
    if (bottom + FADE_HEIGHT <= limit && bottom > fit) {
      fit = bottom
    }
  }
  if (fit > 0) {
    list.style.maxHeight = `${fit + FADE_HEIGHT}px`
  }
  list.scrollTop = scrolled
}

export function PickerListbox({
  id,
  maxHeight = DEFAULT_PICKER_MAX_HEIGHT,
  footer,
  children
}: {
  id: string
  /** Tallest the menu grows, in px, keyboard hints included; less when the window has less room. */
  maxHeight?: number
  /** Drawn under the list, outside its scroll, such as the keyboard hints. */
  footer?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const marker = useRef<HTMLSpanElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const listbox = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLDivElement>(null)
  const claimMenu = useContext(ComposerMenuClaimContext)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [faded, setFaded] = useState(false)
  // Inside the launch setup (a popover or the new-tab menu's submenu), stack over that overlay.
  const layer = useOverlayLayerZ(OVERLAY_TIER.picker)
  const updateFade = useCallback(() => {
    const list = listbox.current
    setFaded(Boolean(list && list.scrollHeight - list.scrollTop - list.clientHeight > 1))
  }, [])
  useLayoutEffect(() => {
    setContainer(marker.current?.closest<HTMLElement>('.native-chat-appearance') ?? document.body)
  }, [])
  // While open, the menu takes the space over the card from a chat's floating pill.
  useLayoutEffect(() => claimMenu?.(), [claimMenu])
  useLayoutEffect(() => {
    const anchor = marker.current?.parentElement
    const floating = surface.current
    if (!anchor || !floating) {
      return
    }
    // autoUpdate also follows moves with no resize or scroll, like dragging the floating panel.
    return autoUpdate(anchor, floating, () => {
      void computePosition(anchor, floating, {
        strategy: 'fixed',
        placement: 'top-start',
        middleware: [
          offset(PICKER_OFFSET),
          size({
            padding: 8,
            apply: ({ rects, availableHeight }) => {
              floating.style.width = `${Math.min(PICKER_PALETTE_WIDTH, rects.reference.width)}px`
              const limit = Math.max(0, Math.min(maxHeight, availableHeight))
              floating.style.maxHeight = `${limit}px`
              const list = listbox.current
              if (list) {
                fitListToWholeRows(list, limit - (footerRef.current?.offsetHeight ?? 0))
                updateFade()
              }
            }
          })
        ]
      }).then(({ x, y }) => {
        floating.style.left = `${x}px`
        floating.style.top = `${y}px`
      })
    })
  }, [container, maxHeight, updateFade])
  // Rows change with every keystroke; the list's height and fade follow them.
  useLayoutEffect(() => {
    const list = listbox.current
    const floating = surface.current
    if (list && floating) {
      const limit = Number.parseFloat(floating.style.maxHeight) || maxHeight
      fitListToWholeRows(list, limit - (footerRef.current?.offsetHeight ?? 0))
    }
    updateFade()
  })
  return (
    <>
      <span ref={marker} />
      {container &&
        createPortal(
          <div
            ref={surface}
            data-picker-palette=""
            data-focus-behavior="composer-suggestions"
            data-kubai-still=""
            className="knotport-popover-glass fixed top-0 left-0 z-50 flex flex-col overflow-hidden rounded-[14px] text-popover-foreground"
            style={layer.style}
          >
            <div
              ref={listbox}
              id={id}
              role="listbox"
              onScroll={updateFade}
              className={cn(
                'scrollbar-sleek relative min-h-0 flex-1 overflow-y-auto scroll-stable scroll-pb-7 px-1.5 pt-1.5 pb-1',
                faded && 'knotport-picker-fade'
              )}
            >
              <OverlayLayerContext value={layer.z}>{children}</OverlayLayerContext>
            </div>
            {footer ? (
              <div ref={footerRef}>
                <OverlayLayerContext value={layer.z}>{footer}</OverlayLayerContext>
              </div>
            ) : null}
          </div>,
          container
        )}
    </>
  )
}

/** `↑↓ Navigate · ↵ Select · Esc Close` under the `/` palette. */
export function PickerKeyHints(): React.JSX.Element {
  const t = useTranslate()
  const hints: [string, string][] = [
    ['↑↓', t('components.native-chat.composer.palette.navigate', 'Navigate')],
    ['↵', t('components.native-chat.composer.palette.select', 'Select')],
    ['Esc', t('components.native-chat.composer.palette.close', 'Close')]
  ]
  return (
    <div
      aria-hidden
      data-picker-key-hints=""
      className="flex h-8 shrink-0 items-center gap-3.5 bg-foreground/[0.03] px-3.75 text-2xs text-muted-foreground"
    >
      {hints.map(([key, label]) => (
        <span key={key} className="flex items-center gap-1.25">
          <kbd className="inline-flex h-4.25 min-w-4.25 items-center justify-center rounded-[5px] bg-foreground/[0.06] px-1.25 font-sans text-3xs font-medium">
            {key}
          </kbd>
          {label}
        </span>
      ))}
    </div>
  )
}

export function PickerOptionButton({
  id,
  selected,
  activeItemRef,
  onChoose,
  onHover,
  title,
  onPointerEnter,
  disabled = false,
  className,
  children
}: {
  id: string
  selected: boolean
  activeItemRef: React.MutableRefObject<HTMLButtonElement | null>
  onChoose: () => void
  /** One highlight: real pointer movement moves it, so rows sliding under a parked pointer during
   *  arrow keys don't take it (mousemove, not mouseenter). */
  onHover?: () => void
  title?: string
  onPointerEnter?: () => void
  /** Shown and selectable, so its reason reads; choosing it runs nothing. */
  disabled?: boolean
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      id={id}
      title={title}
      onPointerEnter={onPointerEnter}
      ref={selected ? activeItemRef : null}
      role="option"
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      type="button"
      onPointerDown={(event) => {
        // Accept before focus transfer because the textarea owns query and caret state.
        event.preventDefault()
        if (event.button === 0) {
          onChoose()
        }
      }}
      onMouseMove={(event) => {
        // Opening or scrolling under a resting pointer sends a zero-movement mousemove.
        const moved = event.movementX !== 0 || event.movementY !== 0
        if (onHover && !selected && moved) {
          onHover()
        }
      }}
      className={cn(pickerRowClassName({ selected, hoverTint: !onHover }), className)}
    >
      {children}
    </button>
  )
}

/** One soft tint, no outline, the same in every `/` and `@` menu; High Contrast gets an outline,
 *  as a tint alone vanishes under forced colors. */
export function pickerRowClassName({
  selected,
  hoverTint = true
}: {
  selected: boolean
  hoverTint?: boolean
}): string {
  return cn(
    'flex h-7.5 w-full shrink-0 items-center gap-2.25 rounded-[9px] px-2.25 text-left text-sm leading-none',
    hoverTint && !selected && 'hover:bg-foreground/[0.04]',
    selected &&
      'bg-foreground/[0.07] dark:bg-foreground/[0.1] forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]'
  )
}

/** A `/` row's columns: icon, command with its argument, then a description that starts at the same
 *  place on every row. */
export function PickerCommandRowContent({
  icon: Icon,
  token,
  argument,
  description,
  trailing,
  selected,
  muted = false
}: {
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
  token: string
  argument?: string | null
  description?: string | null
  trailing?: React.ReactNode
  selected: boolean
  muted?: boolean
}): React.JSX.Element {
  return (
    <>
      <Icon
        aria-hidden
        strokeWidth={1.6}
        className={cn(
          'size-4 shrink-0',
          selected ? 'text-foreground' : 'text-muted-foreground',
          muted && 'opacity-50'
        )}
      />
      <span
        className={cn(
          'flex max-w-[60%] min-w-[126px] shrink-0 items-baseline gap-1.5',
          muted && 'opacity-50'
        )}
      >
        <span className="min-w-0 truncate font-medium">{token}</span>
        {argument ? (
          <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
            {argument}
          </span>
        ) : null}
      </span>
      {description ? (
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-xs',
            selected && !muted ? 'text-foreground' : 'text-muted-foreground'
          )}
        >
          {description}
        </span>
      ) : (
        <span className="flex-1" />
      )}
      {trailing}
    </>
  )
}

/** `<question>` and `[instructions]` read as plain words in the argument column. */
export function pickerArgumentLabel(hint: string | undefined): string | null {
  const plain = hint?.replace(/[<>[\]]/g, '').trim()
  return plain ? plain : null
}

export function getPickerAnnotation(
  item: NativeChatPickerItem,
  t: Translate = translate
): string | null {
  if (item.kind === 'skill' && item.location) {
    return item.location
  }
  if (item.kind === 'command' && item.skillCollision) {
    return t(
      'components.native-chat.composer.skillCommandCollision',
      'Also a skill name - agent decides'
    )
  }
  if (item.kind === 'skill' && item.sources.length > 1) {
    // Use sourceCount because i18next treats count as pluralization input and these keys have no plural variants.
    return t(
      'components.native-chat.composer.skillMultipleSources',
      '{{sourceCount}} sources - agent resolves',
      { sourceCount: item.sources.length }
    )
  }
  return null
}

export function scopeLabel(
  sourceKind: SkillSourceKind | undefined,
  t: Translate = translate
): string {
  const labels: Record<string, string> = {
    repo: t('components.native-chat.composer.skillScopeProject', 'Project'),
    home: t('components.native-chat.composer.skillScopePersonal', 'Personal'),
    bundled: t('components.native-chat.composer.skillScopeBuiltIn', 'Built-in'),
    plugin: t('components.native-chat.composer.skillScopePlugin', 'Plugin')
  }
  return sourceKind ? (labels[sourceKind] ?? '') : ''
}
