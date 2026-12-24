import React, { useCallback, useMemo, useState } from 'react'
import { STATUS_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { Plug, ChevronDown, ChevronRight } from 'lucide-react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useAppStore } from '@/store/index'
import { useQuietPortScan } from '@/lib/workspace-ports/use-quiet-port-scan'
import { useWorktreeRuntimeTarget } from '@/runtime/rpc/targets/use-worktree-runtime-target'
import {
  getUnavailableWorkspacePortHosts,
  type WorkspacePortHostRef
} from '@/lib/workspace-ports/workspace-port-host-availability'
import { getLocalExecutionHostLabel } from '../../../../../shared/execution-host/execution-host'
import {
  getExternalWorkspacePorts,
  getWorkspacePortGroups
} from '@/lib/workspace-ports/workspace-port-groups'
import { SelectedTextCopyMenu } from '@/components/clipboard/SelectedTextCopyMenu'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import { PortRow, WorkspaceGroupRows } from './ports-status-popover-rows'
import { useTranslate } from '@/i18n/use-translate'
import { useStatusResourceDestination } from '../composition/status-resource-destination'
import {
  StatusPopoverEmpty,
  StatusPopoverHeader,
  StatusPopoverSeparator
} from '../popover/status-popover-parts'

export function PortsStatusSegment(): React.JSX.Element {
  const t = useTranslate()
  const scan = useAppStore((s) => s.workspacePortScan?.result ?? null)
  const refreshing = useAppStore((s) => s.workspacePortScanRefreshing)
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const scansByKey = useAppStore((s) => s.workspacePortScansByKey)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const [open, setOpen] = useState(false)
  const [externalOpen, setExternalOpen] = useState(false)
  const { pending: openScanPending, scan: scanOnOpen } = useQuietPortScan()
  const runtimeTarget = useWorktreeRuntimeTarget(activeWorktreeId)

  const workspaceGroups = useMemo(() => getWorkspacePortGroups(scan), [scan])
  const externalPorts = useMemo(() => getExternalWorkspacePorts(scan), [scan])
  const unavailableHosts = useMemo(() => getUnavailableWorkspacePortHosts(scansByKey), [scansByKey])
  const hostLabel = useCallback(
    (host: WorkspacePortHostRef, hostScanKey: string, platform: NodeJS.Platform | null) => {
      if (host.kind === 'local') {
        // Name the scanned host’s OS, not the paired web client’s userAgent.
        return getLocalExecutionHostLabel(platform)
      }
      if (host.kind === 'unknown') {
        return hostScanKey
      }
      return (
        runtimeEnvironments.find((environment) => environment.id === host.environmentId)?.name ??
        host.environmentId
      )
    },
    [runtimeEnvironments]
  )
  const workspacePortCount = workspaceGroups.reduce((count, group) => count + group.ports.length, 0)
  const totalCount = workspacePortCount + externalPorts.length
  const scanPlatform = scan?.platform
  const scanUnavailableReason = scan?.unavailableReason
  const unavailableNotices = useMemo<PortScanUnavailableNotice[]>(() => {
    if (unavailableHosts.length > 0) {
      return unavailableHosts.map((entry) => ({
        id: entry.scanKey,
        host: hostLabel(entry.host, entry.scanKey, entry.platform),
        reason: entry.reason
      }))
    }
    // Why: a projection published without per-host scans has no host to name.
    return scanUnavailableReason && scanPlatform !== undefined
      ? [{ id: 'projection', host: scanPlatform, reason: scanUnavailableReason }]
      : []
  }, [hostLabel, scanPlatform, scanUnavailableReason, unavailableHosts])
  // Only replace an empty list with failure copy; retained last-good ports must remain visible beside their counts.
  const noticeReplacesList = Boolean(scan?.unavailableReason) && totalCount === 0
  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      if (!nextOpen) {
        return
      }
      recordFeatureInteraction('ports')
      if (!runtimeTarget) {
        return
      }
      // Refresh on open to close the quiet 30-second poll window without flashing icons.
      scanOnOpen(runtimeTarget)
    },
    [recordFeatureInteraction, runtimeTarget, scanOnOpen]
  )

  const title = t('auto.components.status.bar.PortsStatusSegment.c22ea609fd', 'Ports')
  const note = [
    externalPorts.length > 0
      ? t('statusBar.resources.externalPortCount', '{{count}} external', {
          count: externalPorts.length
        })
      : null,
    (refreshing || openScanPending) &&
      t(
        'auto.components.status.bar.PortsStatusSegment.c174bbbfed',
        'Scanning for workspace ports...'
      )
  ]
    .filter(Boolean)
    .join(' · ')
  const destination = useStatusResourceDestination(
    'ports',
    {
      title,
      count: t('statusBar.resources.workspacePortCount', '{{count}} workspace ports', {
        count: workspacePortCount,
        defaultValue_one: '{{count}} workspace port'
      }),
      note,
      warning:
        unavailableNotices.length > 0
          ? t('statusBar.resources.portScanUnavailable', 'Port scan unavailable')
          : undefined
    },
    () => handleOpenChange(true)
  )

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={destination.anchorRef} />
      <PopoverContent
        aria-label={title}
        side="top"
        align="end"
        {...STATUS_POPOVER_PLACEMENT}
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        tone="status"
        className="w-[24rem] max-w-[calc(100vw-2rem)]"
        onOpenAutoFocus={destination.onOpenAutoFocus}
        onEscapeKeyDown={destination.onEscapeKeyDown}
        onInteractOutside={destination.onInteractOutside}
        onCloseAutoFocus={destination.onCloseAutoFocus}
      >
        <SelectedTextCopyMenu statusBar>
          <StatusPopoverHeader
            icon={<Plug />}
            title={title}
            meta={t(
              'auto.components.status.bar.PortsStatusSegment.2b84c4d11f',
              '{{value0}} workspace · {{value1}} external',
              { value0: workspacePortCount, value1: externalPorts.length }
            )}
          />
          <StatusPopoverSeparator />

          {unavailableNotices.length > 0 && !noticeReplacesList && (
            <PortScanUnavailableNotices
              notices={unavailableNotices}
              className="mb-2 px-2.5 py-1.5 text-[11.5px] leading-4 text-muted-foreground"
            />
          )}

          {noticeReplacesList ? (
            <PortScanUnavailableNotices
              notices={unavailableNotices}
              className="px-3 py-4 text-center text-[11.5px] leading-4 text-muted-foreground"
            />
          ) : (
            <div className="max-h-[28rem] overflow-y-auto scrollbar-sleek">
              {workspaceGroups.length > 0 ? (
                workspaceGroups.map((group) => (
                  <WorkspaceGroupRows
                    key={group.worktreeId}
                    group={group}
                    activeWorktreeId={activeWorktreeId}
                  />
                ))
              ) : (
                <StatusPopoverEmpty>
                  {refreshing || openScanPending
                    ? t(
                        'auto.components.status.bar.PortsStatusSegment.c174bbbfed',
                        'Scanning for workspace ports...'
                      )
                    : t(
                        'auto.components.status.bar.PortsStatusSegment.3a87d54dfb',
                        'No workspace ports detected'
                      )}
                </StatusPopoverEmpty>
              )}

              <section className="mt-2">
                <button
                  type="button"
                  className="sticky top-0 z-10 flex min-h-8 w-full items-center gap-1.5 bg-(--status-popover-background) px-2.5 text-start text-2xs font-semibold text-muted-foreground hover:text-foreground"
                  aria-expanded={externalOpen}
                  onClick={() => {
                    recordFeatureInteraction('ports')
                    setExternalOpen((value) => !value)
                  }}
                >
                  <span className="min-w-0 truncate">
                    {t(
                      'auto.components.status.bar.PortsStatusSegment.7dac3ecc9d',
                      'External ports'
                    )}
                  </span>
                  <span className="ms-auto shrink-0 tabular-nums">{externalPorts.length}</span>
                  {externalOpen ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                </button>
                {externalOpen && (
                  <div className="flex flex-col gap-0.5">
                    {externalPorts.length > 0 ? (
                      externalPorts.map((port) => (
                        <PortRow
                          key={port.id}
                          port={port}
                          activeWorktreeId={activeWorktreeId}
                          external
                        />
                      ))
                    ) : (
                      <div className="px-2 py-2 text-[11.5px] leading-4 text-muted-foreground">
                        {t(
                          'auto.components.status.bar.PortsStatusSegment.4ebf90c12e',
                          'No external ports detected'
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </SelectedTextCopyMenu>
      </PopoverContent>
    </Popover>
  )
}

type PortScanUnavailableNotice = { id: string; host: string; reason: string }

function PortScanUnavailableNotices({
  notices,
  className
}: {
  notices: PortScanUnavailableNotice[]
  className: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className={className}>
      {notices.map((notice) => (
        <div key={notice.id} className="truncate">
          {t(
            'auto.components.status.bar.PortsStatusSegment.95495019ed',
            'Port scan unavailable on {{value0}}: {{value1}}',
            { value0: notice.host, value1: notice.reason }
          )}
        </div>
      ))}
    </div>
  )
}
