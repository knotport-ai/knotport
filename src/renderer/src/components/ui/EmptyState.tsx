import './empty-state.css'
import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Hourglass, RotateCw } from 'lucide-react'
import { DuotoneAlertTriangle, DuotoneLockKeyhole } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { ErrorDetailsBlock } from '@/components/ui/ErrorDetailsBlock'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type EmptyStateSize = 'page' | 'card' | 'row' | 'menu'
export type EmptyStateKind = 'first-use' | 'no-results' | 'all-done' | 'failed' | 'no-access'

export type EmptyStateAction = {
  /** Optional when `retry` is true (defaults to localized "Try again"). */
  label?: string
  onClick?: () => void
  busy?: boolean
  /** Marks a retry action so it shows a reload icon that turns while retrying (hourglass under reduced motion). */
  retry?: boolean
  /** Explicit visual weight override when a page action is ghost or secondary instead of primary ink. */
  tone?: 'primary' | 'secondary' | 'ghost' | 'link'
  icon?: React.ReactNode
}

export type EmptyStateProps = {
  size?: EmptyStateSize
  kind?: EmptyStateKind
  picture?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  primaryAction?: EmptyStateAction
  secondaryAction?: EmptyStateAction
  /** Custom action nodes for legacy callers migrating from RailPageEmptyState. */
  actions?: React.ReactNode
  /** Raw technical error text tucked behind a collapsible Details disclosure (failed states only). */
  details?: string | null
  defaultDetailsOpen?: boolean
  /** Plays the 300ms + 6px rise entrance (fade-only under reduced motion / reduce-effects). */
  animate?: boolean
  /** Optional surface CSS variable so the 38% duotone body blends cleanly over non-background containers. */
  surfaceVar?: string
  /** Row size only: no side padding, so the title and action sit on the edges of list rows that pad their own content. */
  flush?: boolean
  className?: string
}

function pictureToneForKind(kind: EmptyStateKind): 'accent' | 'neutral' | 'failed' {
  switch (kind) {
    case 'failed':
      return 'failed'
    case 'all-done':
    case 'no-access':
      return 'neutral'
    case 'first-use':
    case 'no-results':
      return 'accent'
  }
}

export function EmptyStateRetryIcon({ busy }: { busy?: boolean }): React.JSX.Element {
  if (!busy) {
    return <RotateCw aria-hidden className="size-3.5" />
  }
  return (
    <>
      <span
        aria-hidden
        className="empty-state-retry-spinning inline-flex shrink-0 motion-reduce:hidden"
      >
        <RotateCw className="size-3.5" />
      </span>
      <Hourglass aria-hidden className="size-3.5 motion-safe:hidden" />
    </>
  )
}

/** Shared retry button ("Try again") with turning reload icon (hourglass under reduced motion). */
export function EmptyStateRetryButton({
  busy,
  onClick,
  variant = 'secondary-pill',
  size = 'sm',
  label,
  className
}: {
  busy?: boolean
  onClick?: () => void
  variant?: 'default' | 'secondary-pill' | 'ghost' | 'link-quiet' | 'outline'
  size?: 'sm' | 'xs' | 'inlineText'
  label?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={onClick}
      className={className}
    >
      <EmptyStateRetryIcon busy={busy} />
      <span>{label ?? t('emptyState.retry', 'Try again')}</span>
    </Button>
  )
}

function ActionButton({
  action,
  emphasis,
  size
}: {
  action: EmptyStateAction
  emphasis: 'primary' | 'secondary'
  size: EmptyStateSize
}): React.JSX.Element {
  const variant =
    action.tone === 'primary'
      ? 'default'
      : action.tone === 'secondary'
        ? 'secondary-pill'
        : action.tone === 'ghost'
          ? 'ghost'
          : action.tone === 'link'
            ? 'link-quiet'
            : size === 'page'
              ? emphasis === 'primary'
                ? 'default'
                : 'secondary-pill'
              : size === 'card'
                ? 'ghost'
                : 'link-quiet'

  const buttonSize = variant === 'link-quiet' ? 'inlineText' : size === 'page' ? 'sm' : 'xs'
  const cardClass = size === 'card' ? 'shrink-0' : undefined

  if (action.retry) {
    return (
      <EmptyStateRetryButton
        variant={variant}
        size={buttonSize}
        busy={action.busy}
        onClick={action.onClick}
        label={action.label}
        className={cardClass}
      />
    )
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={buttonSize}
      disabled={action.busy}
      aria-busy={action.busy || undefined}
      onClick={action.onClick}
      className={cardClass}
    >
      {action.icon ?? null}
      <span>{action.label ?? ''}</span>
    </Button>
  )
}

function FailedDetailsDisclosure({
  details,
  defaultOpen = false,
  align = 'center'
}: {
  details: string
  defaultOpen?: boolean
  align?: 'center' | 'start'
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(defaultOpen)
  const toggleLabel = t('emptyState.details', 'Details')

  return (
    <div
      className={cn(
        'flex w-full flex-col',
        align === 'center' ? 'mt-2 max-w-md items-center' : 'mt-1.5 items-start'
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? (
          <ChevronDown className="size-3" aria-hidden />
        ) : (
          <ChevronRight className="size-3" aria-hidden />
        )}
        <span>{toggleLabel}</span>
      </button>
      {open ? (
        <ErrorDetailsBlock
          detailText={details}
          surface="inner"
          maxHeightClassName="max-h-28"
          className="mt-1.5 w-full"
        />
      ) : null}
    </div>
  )
}

/**
 * Announces `no-results` once when transitioning into that kind rather than re-reading on every
 * keystroke as the query text changes.
 */
function NoResultsKindAnnouncer(): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="sr-only" aria-live="polite" aria-atomic="true">
      {t('emptyState.menu.noResults', 'No results')}
    </span>
  )
}

/**
 * Shared empty, no-results, all-done, failed, and no-access state grown from RailPageEmptyState.
 *
 * - page: picture, title, description, up to two actions, optically centred near 40% height
 * - card: 40×40 tonal tile with 22px icon, title, optional ghost action at the end
 * - row: muted title at list row height, optional link at the end
 * - menu: one muted line (with optional inline Try again for failed pickers)
 *
 * Live regions cover only the title and description (never controls, Details, or Copy), and
 * `no-results` announces once on kind entry instead of on every keystroke.
 */
function defaultPictureForKind(kind: EmptyStateKind, size: EmptyStateSize): React.ReactNode {
  if (size !== 'page' && size !== 'card') {
    return undefined
  }
  const iconSize = size === 'page' ? 48 : 22
  if (kind === 'no-access') {
    return <DuotoneLockKeyhole size={iconSize} />
  }
  if (kind === 'failed') {
    return <DuotoneAlertTriangle size={iconSize} />
  }
  return undefined
}

export function EmptyState({
  size = 'page',
  kind = 'first-use',
  picture,
  title,
  description,
  primaryAction,
  secondaryAction,
  actions,
  details,
  defaultDetailsOpen = false,
  animate = true,
  surfaceVar,
  flush = false,
  className
}: EmptyStateProps): React.JSX.Element {
  const tone = pictureToneForKind(kind)
  const resolvedPicture = picture !== undefined ? picture : defaultPictureForKind(kind, size)
  const isNoResults = kind === 'no-results'
  const showDetails = kind === 'failed' && Boolean(details)
  const surfaceStyle = surfaceVar
    ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: React.CSSProperties accepts CSS custom properties at runtime
      ({ '--empty-state-surface': surfaceVar } as React.CSSProperties)
    : undefined

  if (size === 'menu') {
    const inlineAction = kind === 'failed' ? (primaryAction ?? secondaryAction) : undefined
    return (
      <div
        data-empty-state=""
        data-empty-state-size="menu"
        data-empty-state-kind={kind}
        className={cn(
          'flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground',
          animate && 'empty-state-enter',
          className
        )}
      >
        {isNoResults ? <NoResultsKindAnnouncer /> : null}
        <span
          role={isNoResults ? undefined : 'status'}
          className="min-w-0 leading-4 [overflow-wrap:anywhere]"
        >
          {title}
        </span>
        {inlineAction ? (
          <ActionButton action={inlineAction} emphasis="secondary" size="menu" />
        ) : null}
      </div>
    )
  }

  if (size === 'row') {
    const rowAction = primaryAction ?? secondaryAction
    return (
      <div
        data-empty-state=""
        data-empty-state-size="row"
        data-empty-state-kind={kind}
        className={cn(
          'flex min-h-9 flex-col justify-center px-3 py-2 text-xs text-muted-foreground',
          animate && 'empty-state-enter',
          flush && 'px-0',
          className
        )}
      >
        {isNoResults ? <NoResultsKindAnnouncer /> : null}
        <div className="flex items-center justify-between gap-3">
          <div role={isNoResults ? undefined : 'status'} className="min-w-0">
            <span className="leading-4 [overflow-wrap:anywhere]">{title}</span>
            {description ? (
              <p className="mt-0.5 text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                {description}
              </p>
            ) : null}
          </div>
          {rowAction ? <ActionButton action={rowAction} emphasis="secondary" size="row" /> : null}
        </div>
        {showDetails && details ? (
          <FailedDetailsDisclosure
            details={details}
            defaultOpen={defaultDetailsOpen}
            align="start"
          />
        ) : null}
      </div>
    )
  }

  if (size === 'card') {
    const cardAction = primaryAction ?? secondaryAction
    return (
      <div
        data-empty-state=""
        data-empty-state-size="card"
        data-empty-state-kind={kind}
        style={surfaceStyle}
        className={cn(
          'flex flex-col rounded-xl bg-surface-raised px-3.5 py-3 shadow-surface-raised',
          animate && 'empty-state-enter',
          className
        )}
      >
        {isNoResults ? <NoResultsKindAnnouncer /> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {resolvedPicture ? (
            <div
              data-empty-state-tile=""
              data-empty-state-picture={tone}
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-inner [&_svg]:size-[22px]"
            >
              {resolvedPicture}
            </div>
          ) : null}
          <div role={isNoResults ? undefined : 'status'} className="min-w-[140px] flex-1">
            <p className="text-[13px] leading-[18px] font-medium text-foreground [overflow-wrap:anywhere]">
              {title}
            </p>
            {description ? (
              <p className="mt-0.5 text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                {description}
              </p>
            ) : null}
          </div>
          {cardAction ? (
            <div className="ml-auto shrink-0">
              <ActionButton action={cardAction} emphasis="secondary" size="card" />
            </div>
          ) : null}
        </div>
        {showDetails && details ? (
          <FailedDetailsDisclosure
            details={details}
            defaultOpen={defaultDetailsOpen}
            align="start"
          />
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-empty-state=""
      data-empty-state-size="page"
      data-empty-state-kind={kind}
      data-rail-page-empty-state=""
      style={surfaceStyle}
      className={cn(
        'flex min-h-0 flex-1 flex-col items-center px-6 py-8 text-center',
        animate && 'empty-state-enter',
        className
      )}
    >
      {isNoResults ? <NoResultsKindAnnouncer /> : null}
      <div className="min-h-4 flex-[2]" aria-hidden />
      <div className="flex w-full max-w-sm flex-col items-center">
        {resolvedPicture ? (
          <div
            data-empty-state-picture={tone}
            aria-hidden
            className="mb-3.5 flex items-center justify-center"
          >
            {resolvedPicture}
          </div>
        ) : null}
        <div role={isNoResults ? undefined : 'status'} className="flex flex-col items-center">
          <p className="text-sm font-medium text-foreground text-balance [overflow-wrap:anywhere]">
            {title}
          </p>
          {description ? (
            <p className="mt-1.5 max-w-[34ch] text-xs leading-relaxed text-muted-foreground text-balance [overflow-wrap:anywhere]">
              {description}
            </p>
          ) : null}
        </div>
        {primaryAction || secondaryAction || actions ? (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {primaryAction ? (
              <ActionButton action={primaryAction} emphasis="primary" size="page" />
            ) : null}
            {secondaryAction ? (
              <ActionButton action={secondaryAction} emphasis="secondary" size="page" />
            ) : null}
            {actions}
          </div>
        ) : null}
        {showDetails && details ? (
          <FailedDetailsDisclosure details={details} defaultOpen={defaultDetailsOpen} />
        ) : null}
      </div>
      <div className="min-h-6 flex-[3]" aria-hidden />
    </div>
  )
}
