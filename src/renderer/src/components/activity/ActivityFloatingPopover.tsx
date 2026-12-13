import React, { useMemo, useRef, useState } from 'react'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { ActivityThreadCollapseContext } from '@/components/activity/thread-list/activity-thread-collapse-context'
import { SidebarActivityBody } from '@/components/sidebar/sidebar-activity-body'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { setActivityPopoverOpen, useActivityPopoverOpen } from './activity-popover-store'

export const ACTIVITY_FLOATING_POPOVER_ID = 'knotport-activity-floating-popover'

export function ActivityFloatingPopover({
  tooltip,
  inbox = true,
  children
}: {
  tooltip?: React.ReactNode
  inbox?: boolean
  children: React.ReactElement
}): React.JSX.Element {
  const t = useTranslate()
  const open = useActivityPopoverOpen()
  const hasOpened = useLatchedOpen(open)
  const readFilter = useAppStore((s) => s.agentsReadFilter)
  const setReadFilter = useAppStore((s) => s.setAgentsReadFilter)
  const groupBy = useAppStore((s) => s.agentsGroupBy)
  const setGroupBy = useAppStore((s) => s.setAgentsGroupBy)
  const [query, setQuery] = useState('')
  const scrollTopRef = useRef(0)
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<ReadonlySet<string>>(() => new Set())
  const collapseState = useMemo(
    () => ({
      collapsedGroupKeys,
      onToggleGroupCollapse: (groupKey: string) =>
        setCollapsedGroupKeys((prev) => {
          const next = new Set(prev)
          if (next.has(groupKey)) {
            next.delete(groupKey)
          } else {
            next.add(groupKey)
          }
          return next
        })
    }),
    [collapsedGroupKeys]
  )
  const [countTarget, setCountTarget] = useState<HTMLSpanElement | null>(null)
  const [actionsTarget, setActionsTarget] = useState<HTMLSpanElement | null>(null)

  const trigger = <PopoverTrigger asChild>{children}</PopoverTrigger>

  return (
    <Popover open={open} onOpenChange={setActivityPopoverOpen}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={6}>
            <span className="flex items-center gap-1.5">{tooltip}</span>
          </TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      {hasOpened ? (
        <PopoverContent
          id={ACTIVITY_FLOATING_POPOVER_ID}
          side="right"
          align="start"
          sideOffset={8}
          tone="activity"
          wheelScroll
          data-activity-floating-popover=""
          className="flex h-[min(560px,calc(100vh-32px))] max-h-[min(560px,calc(100vh-32px))] w-[340px] flex-col"
        >
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[12.5px] font-semibold text-foreground">
                {t('appRail.activity', 'Activity')}
              </span>
              <span ref={setCountTarget} className="flex shrink-0 items-center" />
            </div>
            <span ref={setActionsTarget} className="flex shrink-0 items-center gap-1" />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <React.Suspense fallback={<div className="min-h-0 flex-1" />}>
              <ActivityThreadCollapseContext.Provider value={collapseState}>
                <SidebarActivityBody
                  inbox={inbox}
                  active={open}
                  readFilter={readFilter}
                  setReadFilter={setReadFilter}
                  groupBy={groupBy}
                  setGroupBy={setGroupBy}
                  query={query}
                  setQuery={setQuery}
                  optionsTarget={actionsTarget}
                  countTarget={countTarget}
                  badgeTarget={null}
                  badgeTooltipTarget={null}
                  scrollTopRef={scrollTopRef}
                  onNavigate={() => setActivityPopoverOpen(false)}
                />
              </ActivityThreadCollapseContext.Provider>
            </React.Suspense>
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
