import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, Server } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  killWorkspacePortOnExecutionHost,
  scanWorkspacePortsOnExecutionHost,
  type HostScopedPortHost
} from '@/lib/workspace-ports/workspace-port-scan-client'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  WorkspacePort,
  WorkspacePortHostScanResult
} from '../../../../../shared/workspace/ports/workspace-ports'
import {
  normalizeExecutionHostId,
  parseExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { LocalPortSection } from './local-port-section'
import { LocalPortDetailsDialog } from './local-port-details-dialog'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { PortScanErrorCard } from './PortScanErrorCard'

const HOST_SCOPED_PORT_SCAN_INTERVAL_MS = 30_000

function hostScopedPortHostKey(host: HostScopedPortHost): string {
  return JSON.stringify([host.route.target, host.executionHostId, host.worktreeId])
}

/** Scan/stop SSH ports through their owner; opening URLs here would reach the client instead of that host. */
export function HostScopedPortsPanel({
  host,
  isVisible
}: {
  /** Must keep its identity while the host is unchanged; each new identity starts a scan. */
  host: HostScopedPortHost
  isVisible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hostKey = hostScopedPortHostKey(host)
  // Key scan results so a late response cannot appear under a newly selected host.
  const [scanned, setScanned] = useState<{ key: string; scan: WorkspacePortHostScanResult } | null>(
    null
  )
  const [refreshing, setRefreshing] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [detailsPort, setDetailsPort] = useState<WorkspacePort | null>(null)
  const scan = scanned?.key === hostKey ? scanned.scan : null

  // Only the latest scan started may land: a slow earlier one would undo a newer answer.
  const latestScan = useRef(0)
  const refresh = useCallback(async () => {
    const turn = ++latestScan.current
    setRefreshing(true)
    try {
      const next = await scanWorkspacePortsOnExecutionHost(host)
      if (turn === latestScan.current) {
        setScanned({ key: hostKey, scan: next })
      }
    } catch (error) {
      if (turn !== latestScan.current) {
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      setScanned({
        key: hostKey,
        scan: {
          executionHostId: host.executionHostId,
          platform: 'unknown',
          scannedAt: Date.now(),
          ports: [],
          unavailableReason:
            message ||
            translate(
              'auto.components.right.sidebar.PortsPanel.740aca88ab',
              'Workspace port scan failed.'
            )
        }
      })
    } finally {
      if (turn === latestScan.current) {
        setRefreshing(false)
      }
    }
  }, [host, hostKey])

  useEffect(() => {
    if (!isVisible) {
      return
    }
    return installWindowVisibilityInterval({
      run: () => void refresh(),
      slowWhileUnfocused: true,
      intervalMs: HOST_SCOPED_PORT_SCAN_INTERVAL_MS
    })
  }, [isVisible, refresh])

  const handleStopPort = useCallback(
    async (port: WorkspacePort) => {
      if (!scan || !port.pid) {
        return
      }
      const result = await killWorkspacePortOnExecutionHost(host, {
        scannedHostId: scan.executionHostId,
        pid: port.pid,
        port: port.port
      }).catch(() => ({
        ok: false as const,
        reason: translate(
          'emptyState.rightSidebar.stopPortFailed',
          'Couldn’t stop the process on :{{port}}.',
          { port: port.port }
        )
      }))
      if (!result.ok) {
        toast.error(result.reason)
        return
      }
      toast.success(
        translate(
          'auto.components.right.sidebar.PortsPanel.97b562d21d',
          'Stopped process on :{{value0}}',
          { value0: port.port }
        )
      )
      void refresh()
    },
    [host, refresh, scan]
  )

  const ports = useMemo(() => scan?.ports ?? [], [scan])
  const parsedHost = parseExecutionHostId(host.executionHostId)
  const normalizedHostId = normalizeExecutionHostId(host.executionHostId)
  const sshEnvironmentId =
    host.route.target.kind === 'environment' ? host.route.target.environmentId : null
  const resolvedHostLabel = useAppStore((s) => {
    if (!normalizedHostId) {
      return null
    }
    const label = selectExecutionHostDisplayLabel(s, normalizedHostId, {
      sshEnvironmentId,
      t
    })
    if (
      !label ||
      label === host.executionHostId ||
      label === normalizedHostId ||
      (parsedHost?.kind === 'ssh' && label === parsedHost.targetId)
    ) {
      return null
    }
    return label
  })
  const hostLabel = resolvedHostLabel ?? t('emptyState.rightSidebar.thisHost', 'this host')
  const hostLabelIsFallback = resolvedHostLabel === null
  // While the failed scan's card offers Try again, Refresh Ports steps aside in its place: one way to scan.
  const cardRetries = Boolean(scan?.unavailableReason && !scan.unsupportedCode)

  return (
    <div className="flex flex-col h-full overflow-y-auto scrollbar-sleek">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border">
        <span className="text-[11px] font-semibold text-muted-foreground">
          {t('auto.components.right.sidebar.PortsPanel.6bc058dbe1', 'Ports')}
        </span>
        <Tooltip>
          <TooltipTrigger asChild className={cardRetries ? 'invisible' : undefined}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => void refresh()}
              disabled={refreshing || cardRetries}
              aria-hidden={cardRetries || undefined}
              aria-label={t('auto.components.right.sidebar.PortsPanel.7822e3edc6', 'Refresh Ports')}
            >
              <RefreshCw size={14} className={cn(refreshing && 'animate-spin')} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('auto.components.right.sidebar.PortsPanel.7822e3edc6', 'Refresh Ports')}
          </TooltipContent>
        </Tooltip>
      </div>

      {scan?.unavailableReason ? (
        <PortScanErrorCard
          hostLabel={hostLabel}
          hostLabelIsFallback={hostLabelIsFallback}
          reason={scan.unavailableReason}
          unsupportedCode={scan.unsupportedCode}
          refreshing={refreshing}
          onRetry={() => void refresh()}
        />
      ) : !scan ? (
        <div
          role="status"
          aria-label={t('auto.components.right.sidebar.PortsPanel.0d63d94db3', 'Scanning...')}
          className="space-y-2 px-3 py-3"
        >
          <Skeleton shape="control" className="h-9 w-full" />
          <Skeleton shape="control" className="h-9 w-full" />
        </div>
      ) : ports.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 px-4 text-center text-muted-foreground">
          <Server size={32} className="mb-3 opacity-50" />
          <p className="text-sm">
            {t('auto.components.right.sidebar.PortsPanel.38b16cfbef', 'No ports detected')}
          </p>
        </div>
      ) : (
        <LocalPortSection
          id="detected"
          title={t('auto.components.right.sidebar.PortsPanel.36b1b2984a', 'Detected')}
          ports={ports}
          emptyText={
            scan
              ? undefined
              : t('auto.components.right.sidebar.PortsPanel.0d63d94db3', 'Scanning...')
          }
          collapsed={collapsed}
          onToggle={() => setCollapsed((value) => !value)}
          onStopPort={(port) => void handleStopPort(port)}
          onShowDetails={setDetailsPort}
        />
      )}

      <LocalPortDetailsDialog port={detailsPort} onClose={() => setDetailsPort(null)} />
    </div>
  )
}
