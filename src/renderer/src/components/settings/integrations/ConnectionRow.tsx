// One row of a Connections group: who or what it is, its state, and what opens under it.
// Every row ends on the same rail: state, then one action or ⋯, then the chevron, whose tip meets the
// card's inner edge. A row without a chevron ends its action's text on that edge instead.
import { useId } from 'react'
import { ChevronRight, MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { NoticeSlot } from '@/components/ui/notice-slot'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useSettingsTargetReveal } from '../section-layout/settings-target-highlight'

export function ConnectionRow({
  id,
  rowRef,
  icon,
  name,
  tags,
  detail,
  problem,
  summary,
  status,
  actions,
  menuItems,
  open = false,
  onOpenChange,
  footer,
  details,
  children
}: {
  id?: string
  /** The row's own line, without what opens under it. */
  rowRef?: React.Ref<HTMLDivElement>
  icon: React.ReactNode
  name: string
  tags?: React.ReactNode
  detail?: React.ReactNode
  problem?: string | null
  summary?: React.ReactNode
  status?: React.ReactNode
  actions?: React.ReactNode
  /** Items of the row's own menu; absent for a row without one. */
  menuItems?: React.ReactNode
  open?: boolean
  /** Absent for a row with nothing under it. */
  onOpenChange?: (open: boolean) => void
  footer?: React.ReactNode
  /** Controls of the same service, under `children`; kept mounted so a settings jump can open them. */
  details?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const bodyId = useId()
  const revealRef = useSettingsTargetReveal<HTMLDivElement>(() => {
    if (details) {
      onOpenChange?.(true)
    }
  })
  return (
    <div ref={revealRef} id={id} data-settings-row="" className="scroll-mt-6 py-3">
      <div ref={rowRef} className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {icon}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="min-w-0 truncate text-sm font-medium text-foreground" title={name}>
                {name}
              </span>
              {tags}
            </div>
            {detail ? (
              <div className="mt-0.5 text-xs text-badge-neutral wrap-anywhere">{detail}</div>
            ) : null}
            <NoticeSlot open={Boolean(problem)}>
              {problem ? (
                <div className="pt-0.5 text-settings-detail text-destructive wrap-anywhere">
                  {problem}
                </div>
              ) : null}
            </NoticeSlot>
          </div>
        </div>
        <div
          data-connection-rail=""
          className={cn('flex shrink-0 items-center gap-1', onOpenChange ? '-mr-2.5' : '-mr-2')}
        >
          {summary ? (
            <span className="shrink-0 text-xs text-muted-foreground">{summary}</span>
          ) : null}
          {status}
          {actions}
          {menuItems ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t(
                    'auto.components.settings.serverList.moreActions',
                    'More actions for {{name}}',
                    { name }
                  )}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {menuItems}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : onOpenChange && !actions ? (
            // Holds the ⋯ column, so a state reads down one line whether or not its row has a menu.
            <span aria-hidden className="size-6 shrink-0" />
          ) : null}
          {onOpenChange ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-expanded={open}
              aria-controls={bodyId}
              aria-label={t('settings.connections.showAccess', 'Who can use {{name}}', { name })}
              onClick={() => onOpenChange(!open)}
            >
              <ChevronRight
                className={cn(
                  'transition-transform motion-reduce:transition-none',
                  open && 'rotate-90'
                )}
              />
            </Button>
          ) : null}
        </div>
      </div>
      {footer}
      {onOpenChange ? (
        // Reaches the card's edge, so a control's hover fill past the rail isn't clipped.
        <Collapse
          open={open}
          id={bodyId}
          keepMounted={details !== undefined}
          className="-mr-3"
          allowFocusRingOverflow
        >
          <div className="pt-1 pr-3 pl-8">
            {children}
            {details}
          </div>
        </Collapse>
      ) : null}
    </div>
  )
}
