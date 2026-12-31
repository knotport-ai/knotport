import type { ComponentProps, KeyboardEvent, ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { drivesModelList } from './agent-picker-list-keys'

const SKELETON_WIDTHS = ['64%', '52%', '72%', '46%', '58%', '66%', '50%']

/**
 * A popover's picker: 432px for every agent, model and state. In a short window the model list gives way
 * first, down to four rows; then the panes scroll over the bottom row.
 */
export function AgentPickerShell({
  children,
  footer,
  ...props
}: Omit<ComponentProps<'div'>, 'className'> & { footer: ReactNode }): React.JSX.Element {
  return (
    <div
      {...props}
      data-agent-launch-picker="true"
      className="flex h-[min(27rem,var(--radix-popover-content-available-height))] flex-col"
    >
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        {children}
      </div>
      {footer}
    </div>
  )
}

/**
 * The list picks its highlighted row on Enter from anywhere inside it, so the keys of a button, link or
 * switch beside the models stay its own. The search field and the list itself still drive the list.
 */
function keepControlKeys(event: KeyboardEvent<HTMLElement>): void {
  if (!drivesModelList(event.target) && event.key !== 'Escape' && event.key !== 'Tab') {
    event.stopPropagation()
  }
}

/** The model list's inset search row. */
export function AgentPickerSearchRow({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex h-12 shrink-0 items-center px-2 [&>*]:flex-1" onKeyDown={keepControlKeys}>
      {children}
    </div>
  )
}

/**
 * The end of the search field: one slot for the refresh button, for nothing, and for the field's own
 * clear button once something is typed, so the field keeps its width.
 */
export function AgentPickerSearchEnd({
  query,
  children
}: {
  query: string
  children?: ReactNode
}): React.JSX.Element | null {
  // Why -mx: a 20px button in the 15px the clear button takes.
  return query ? null : <span className="-mx-[2.5px] flex size-5 shrink-0">{children}</span>
}

/** The effort slider's row under the card, at one height for every model. */
export function AgentPickerDock({ children }: { children?: ReactNode }): React.JSX.Element {
  return <div className="flex h-20 shrink-0 px-3.5 pt-2.5 pb-3">{children}</div>
}

/** Rows as tall as the models they stand in for while an agent's list is on the way. */
export function AgentPickerModelSkeleton(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="p-1" data-agent-picker-skeleton="">
      {SKELETON_WIDTHS.map((width) => (
        <div key={width} className="flex h-8 items-center px-2">
          <span className="palette-skeleton-bar h-2.5 rounded-full" style={{ width }} />
        </div>
      ))}
    </div>
  )
}

/**
 * The model list's card: a 28px header (whose models, how many, the model's modes) over the list, then
 * any option rows. It takes the height its picker leaves; the list gives way to the rows and to a short
 * window by whole models, four at least. `compact` is for a card that never lists models.
 */
export function AgentPickerModelCard({
  title,
  count,
  loading,
  actions,
  rows,
  compact = false,
  children
}: {
  title: string
  /** Models on offer; omitted when the list is not one agent's. */
  count?: number
  loading?: boolean
  /** Mode chips at the header's right end. */
  actions?: ReactNode
  /** Further option rows under the list; it gives them their height, down to four models. */
  rows?: ReactNode
  compact?: boolean
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const detail = loading
    ? t('agentPicker.catalogLoading', 'Loading models…')
    : count
      ? t('agentPicker.modelCount', '{{count}} models', {
          count,
          defaultValue_one: '{{count}} model'
        })
      : null
  return (
    <div
      // Why basis-auto: the list counts as four models here, so this is never shorter than they need.
      className={cn('flex flex-col px-2', !compact && 'shrink-0 grow basis-auto')}
    >
      <div
        data-agent-picker-card=""
        className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-muted/55"
        onKeyDown={keepControlKeys}
      >
        <div className="flex h-7 shrink-0 items-center justify-between gap-2 pr-1.5 pl-3 text-2xs text-muted-foreground">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold">{title}</span>
            <span role={loading ? 'status' : undefined} className="shrink-0 opacity-75">
              {detail}
            </span>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
        </div>
        {compact ? (
          children
        ) : (
          <div className="flex h-0 min-h-34 grow flex-col">
            {/* Rounded down to its top padding and whole rows, so a short window never cuts a model. */}
            <div
              data-agent-picker-list=""
              className="flex max-h-[calc(round(down,100%_-_0.25rem,2rem)_+_0.25rem)] min-h-0 flex-1 flex-col"
            >
              {children}
            </div>
          </div>
        )}
        {rows}
      </div>
    </div>
  )
}
