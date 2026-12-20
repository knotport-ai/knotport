// One section of a bot's right panel: the left sidebar's header anatomy (inline chevron after title,
// the whole header folds it) over flush rows. Idle header actions show on hover or keyboard focus; live ones always show.
import { useId } from 'react'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { cn } from '@/lib/class-names'
import { SidebarSectionFoldChevron } from '../sidebar/sidebar-section-fold'
import type { BotPanelFold } from './use-bot-panel-fold'

export function BotPanelSectionHeader({
  title,
  fold,
  bodyId,
  summary,
  actions,
  actionsShown = false,
  live
}: {
  title: string
  fold?: BotPanelFold
  bodyId?: string
  /** Quiet text after the title, such as a folded group's count. */
  summary?: React.ReactNode
  /** Idle controls at the end, shown on hover or focus. */
  actions?: React.ReactNode
  /** Shows the idle controls anyway, so focus can move to one. */
  actionsShown?: boolean
  /** Controls at the end that always show, such as a live spinner. */
  live?: React.ReactNode
}): React.JSX.Element {
  const titleId = useId()
  const summaryId = useId()
  return (
    <div className="group/section relative flex h-7 min-w-0 items-center gap-1 pr-2 pl-2">
      {fold ? (
        <button
          type="button"
          // Its name is the header as shown, so a folded count is read with it ("Planned 3, collapsed").
          aria-labelledby={summary != null ? `${titleId} ${summaryId}` : titleId}
          aria-expanded={fold.open}
          aria-controls={bodyId}
          className="peer absolute inset-0 rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={(event) => {
            fold.onOpenChange(!fold.open)
            // A clicked header must not keep focus (and its revealed actions) once the pointer leaves.
            if (event.detail > 0) {
              event.currentTarget.blur()
            }
          }}
        />
      ) : null}
      <h3
        id={titleId}
        className="pointer-events-none min-w-0 truncate text-[13px]/5 font-semibold text-foreground select-none"
      >
        {title}
      </h3>
      {summary != null ? (
        <span
          id={summaryId}
          className="pointer-events-none shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {summary}
        </span>
      ) : null}
      {fold ? <SidebarSectionFoldChevron collapsed={!fold.open} /> : null}
      {actions || live ? (
        <span className="relative ml-auto flex shrink-0 items-center gap-0.5">
          {actions ? (
            <span
              className={cn(
                'flex items-center gap-0.5 group-hover/section:visible group-focus-within/section:visible',
                actionsShown ? 'visible' : 'invisible'
              )}
            >
              {actions}
            </span>
          ) : null}
          {live}
        </span>
      ) : null}
    </div>
  )
}

export function BotPanelSection({
  title,
  fold,
  summary,
  actions,
  actionsShown,
  live,
  folded,
  className,
  ref,
  children
}: {
  title: string
  fold?: BotPanelFold
  summary?: React.ReactNode
  actions?: React.ReactNode
  actionsShown?: boolean
  live?: React.ReactNode
  /** What stays listed under the header while folded. */
  folded?: React.ReactNode
  className?: string
  ref?: React.Ref<HTMLElement>
  children: React.ReactNode
}): React.JSX.Element {
  const bodyId = useId()
  const open = fold?.open ?? true
  const { mounted, expanded } = useAnimatedCollapseOpen(open, 200)
  return (
    <section ref={ref} className={cn('flex flex-col gap-0.5', className)}>
      <BotPanelSectionHeader
        title={title}
        fold={fold}
        bodyId={bodyId}
        summary={summary}
        actions={actions}
        actionsShown={actionsShown}
        live={live}
      />
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none',
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'
        )}
        inert={!open || undefined}
        aria-hidden={!open || undefined}
      >
        <div id={bodyId} className="flex min-h-0 flex-col overflow-hidden">
          {mounted ? children : null}
        </div>
      </div>
      {!open && folded ? <div className="flex flex-col">{folded}</div> : null}
    </section>
  )
}
