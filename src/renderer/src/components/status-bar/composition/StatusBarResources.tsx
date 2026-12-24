import { Activity, ChevronRight, MemoryStick, Plug, Server } from 'lucide-react'
import { STATUS_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './status-bar-context-menu-policy'
import {
  StatusResourceContext,
  type StatusResourceDestination,
  type StatusResourceId
} from './status-resource-destination'
import { cn } from '@/lib/class-names'
import {
  StatusPopoverHeader,
  StatusPopoverSection,
  STATUS_POPOVER_ROW_TITLE,
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_TWO_LINE_ROW
} from '../popover/status-popover-parts'

const ResourceUsageStatusSegment = lazyWithRetry(() =>
  import('../resources/ResourceUsageStatusSegment').then((module) => ({
    default: module.ResourceUsageStatusSegment
  }))
)
const PortsStatusSegment = lazyWithRetry(() =>
  import('../host-connections/PortsStatusSegment').then((module) => ({
    default: module.PortsStatusSegment
  }))
)
const SshStatusSegment = lazyWithRetry(() =>
  import('../host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

const destinations = [
  { id: 'resources', Icon: MemoryStick },
  { id: 'ports', Icon: Plug },
  { id: 'hosts', Icon: Server }
] as const

export function StatusBarResources({
  showResourceUsage,
  showPorts,
  showSsh
}: {
  showResourceUsage: boolean
  showPorts: boolean
  showSsh: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('statusBar.resources.label', 'Terminals, ports, and remote hosts')
  const warningId = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const chooserRef = useRef<HTMLDivElement>(null)
  const destinationToOpen = useRef<StatusResourceId | null>(null)
  const destinationToFocus = useRef<StatusResourceId | null>(null)
  const [open, setOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [registered, setRegistered] = useState<
    Partial<Record<StatusResourceId, StatusResourceDestination | null>>
  >({})
  const register = useCallback((id: StatusResourceId, value: StatusResourceDestination | null) => {
    setRegistered((current) => ({ ...current, [id]: value }))
  }, [])
  const returnToChooser = useCallback((id: StatusResourceId) => {
    destinationToFocus.current = id
    setOpen(true)
  }, [])
  const group = useMemo(
    () => ({ anchorRef, register, returnToChooser }),
    [register, returnToChooser]
  )
  const rows = destinations.flatMap(({ id, Icon }) => {
    const row = registered[id]
    return row ? [{ ...row, id, Icon }] : []
  })
  const warning = rows.flatMap((row) => (row.warning ? [row.warning] : [])).join(' · ')

  const hasDestinations = rows.length > 0
  useEffect(() => {
    if (!hasDestinations) {
      destinationToOpen.current = null
      destinationToFocus.current = null
      setOpen(false)
      setTooltipOpen(false)
    }
  }, [hasDestinations])

  return (
    <StatusResourceContext value={group}>
      <div className={hasDestinations ? 'relative inline-flex shrink-0' : 'contents'}>
        <Suspense fallback={null}>
          {showResourceUsage && <ResourceUsageStatusSegment />}
          {showPorts && <PortsStatusSegment />}
          {showSsh && <SshStatusSegment />}
        </Suspense>
        {hasDestinations && (
          <Popover
            open={open}
            onOpenChange={(next) => {
              setOpen(next)
              setTooltipOpen(false)
            }}
          >
            <Tooltip open={tooltipOpen && !open} onOpenChange={setTooltipOpen}>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    ref={anchorRef}
                    type="button"
                    {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
                    aria-label={label}
                    aria-describedby={warning ? warningId : undefined}
                    data-resource-manager-trigger={registered.resources ? '' : undefined}
                    className="relative inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent/70 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent/70"
                  >
                    <Activity aria-hidden="true" className="size-3" />
                    {warning && (
                      <span
                        aria-hidden="true"
                        data-status-resource-warning=""
                        className="pointer-events-none absolute -end-0.5 -top-0.5 grid size-2.5 place-items-center rounded-full bg-status-warning-text text-[8px] leading-none font-bold text-background ring-1 ring-background"
                      >
                        !
                      </span>
                    )}
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>
                {label}
              </TooltipContent>
            </Tooltip>
            {warning && (
              <span id={warningId} className="sr-only">
                {warning}
              </span>
            )}
            <PopoverContent
              ref={chooserRef}
              side="top"
              align="end"
              {...STATUS_POPOVER_PLACEMENT}
              {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
              aria-label={label}
              tone="status"
              className="w-[304px] max-w-[calc(100vw-1rem)] whitespace-normal"
              onOpenAutoFocus={(event) => {
                const id = destinationToFocus.current
                destinationToFocus.current = null
                const row = id
                  ? chooserRef.current?.querySelector<HTMLButtonElement>(
                      `[data-status-resource-destination="${id}"]`
                    )
                  : null
                if (row) {
                  event.preventDefault()
                  row.focus()
                }
              }}
              onCloseAutoFocus={(event) => {
                const id = destinationToOpen.current
                destinationToOpen.current = null
                const destination = id ? registered[id] : null
                if (destination) {
                  // Hand off only after the chooser's focus scope closes.
                  event.preventDefault()
                  destination.open()
                }
              }}
            >
              <div className="scrollbar-sleek max-h-[calc(var(--radix-popover-content-available-height)-1rem)] overflow-y-auto">
                <StatusPopoverHeader title={t('resourceManager.resources', 'Resources')} />
                <StatusPopoverSection>
                  {rows.map(({ id, Icon, title, count, note, warning: rowWarning }) => (
                    <button
                      key={id}
                      type="button"
                      data-status-resource-destination={id}
                      className={cn(
                        STATUS_POPOVER_TWO_LINE_ROW,
                        'w-full min-w-0 cursor-pointer text-start outline-none hover:bg-accent focus-visible:bg-accent'
                      )}
                      aria-describedby={note || rowWarning ? `${warningId}-${id}` : undefined}
                      onClick={() => {
                        destinationToOpen.current = id
                        setOpen(false)
                      }}
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className={STATUS_POPOVER_ROW_TITLE}>{title}</span>
                        <span className={STATUS_POPOVER_ROW_SUBTITLE}>
                          <span className="truncate" title={count}>
                            {count}
                          </span>
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    </button>
                  ))}
                </StatusPopoverSection>
                {rows.map(({ id, title, note, warning: rowWarning }) =>
                  note || rowWarning ? (
                    <p
                      key={id}
                      id={`${warningId}-${id}`}
                      className="mt-2 px-2.5 text-[11.5px] leading-4 text-muted-foreground"
                    >
                      <span className="font-medium">{title}</span> · {note}
                      {note && rowWarning && ' · '}
                      {rowWarning && <span className="text-status-warning-text">{rowWarning}</span>}
                    </p>
                  ) : null
                )}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
    </StatusResourceContext>
  )
}
