// One row of a Connections group: who or what it is, its state, and what opens under it.
import { useId } from 'react'
import { ChevronRight, MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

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
  children
}: {
  id?: string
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
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const bodyId = useId()
  return (
    <div ref={rowRef} id={id} data-settings-row="" className="scroll-mt-6 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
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
            {problem ? (
              <div className="mt-0.5 text-settings-detail text-destructive wrap-anywhere">
                {problem}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-x-2.5 gap-y-1">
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
        <Collapse open={open} id={bodyId} allowFocusRingOverflow>
          <div className="pt-1 pl-8">{children}</div>
        </Collapse>
      ) : null}
    </div>
  )
}
