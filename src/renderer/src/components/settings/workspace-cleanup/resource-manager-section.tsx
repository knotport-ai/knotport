// @protected-copy: the controls remove local files.
import { ArrowRightLeft, HardDrive, ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  ResourceCleanupEstimate,
  ResourceCleanupKind,
  ResourceCleanupSnapshot
} from '../../../../../shared/workspace-cleanup/resource-cleanup'
import type { HostResourceHealth } from '../../../../../shared/diagnostics/resource-health'
import { Button } from '../../ui/button'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']

function formatSize(bytes: number, locale: string): string {
  const index =
    bytes > 0 ? Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0
  return `${(bytes / 1024 ** index).toLocaleString(locale, { maximumFractionDigits: 1 })} ${UNITS[index]}`
}

function HealthWarnings({ health }: { health?: HostResourceHealth }): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const swap = health?.swap
  const disk = health?.systemVolume
  if (!swap?.elevated && !disk?.low) {
    return null
  }
  return (
    <div className="mb-3.5 flex flex-wrap gap-3.5" role="status">
      {swap?.elevated ? (
        <WarningTile
          icon={<ArrowRightLeft className="size-4" />}
          title={t('resourceManager.cleanup.swap', 'High swap usage')}
          value={formatSize(swap.usedBytes, locale)}
          detail={t(
            'resourceManager.cleanup.swapHelp',
            'Close idle sessions to reduce memory use.'
          )}
        />
      ) : null}
      {disk?.low ? (
        <WarningTile
          icon={<HardDrive className="size-4" />}
          title={t('resourceManager.cleanup.disk', 'Low disk space')}
          value={t('resourceManager.cleanup.free', '{{size}} free', {
            size: formatSize(disk.availableBytes, locale)
          })}
          detail={t('resourceManager.cleanup.diskHelp', 'Below the 25 GiB free space threshold.')}
        />
      ) : null}
    </div>
  )
}

function WarningTile({
  icon,
  title,
  value,
  detail
}: {
  icon: React.ReactNode
  title: string
  value: string
  detail: string
}): React.JSX.Element {
  return (
    <div className="min-w-0 flex-[1_1_17rem] rounded-[10px] bg-status-warning-background px-3 py-2.5 text-badge-warning">
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm leading-5 font-medium">
        <span className="inline-flex items-center gap-1.5">
          {icon}
          {title}
        </span>
        <span className="whitespace-nowrap tabular-nums">{value}</span>
      </div>
      <p className="mt-0.5 text-xs leading-[18px]">{detail}</p>
    </div>
  )
}

function CleanupRow({
  title,
  detail,
  estimate,
  label,
  busy,
  onClick
}: {
  title: string
  detail: string
  estimate?: ResourceCleanupEstimate
  label: string
  busy: boolean
  onClick: () => void
}): React.JSX.Element {
  const locale = useIntlLocale()
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
      <div className="min-w-[min(13rem,100%)] flex-1 space-y-0.5">
        <div className="text-sm font-medium">{title}</div>
        <p className="min-h-4 text-xs text-muted-foreground">{detail}</p>
      </div>
      <div className="flex items-center gap-3.5 text-xs font-medium">
        <span className="tabular-nums">{estimate ? formatSize(estimate.bytes, locale) : '—'}</span>
        <Button
          variant="secondary-pill"
          size="sm"
          disabled={busy || !estimate?.bytes}
          onClick={onClick}
        >
          {label}
        </Button>
      </div>
    </div>
  )
}

export function ResourceManagerSection(): React.JSX.Element {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<ResourceCleanupSnapshot>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const version = useRef(0)
  const api = window.api.workspaceCleanup
  useEffect(() => {
    const generation = version
    const initial = ++generation.current
    void api.resources?.().then(
      (result) => {
        if (initial === version.current) {
          setSnapshot(result)
          setBusy(false)
        }
      },
      () => {
        if (initial === version.current) {
          setFailed(true)
          setBusy(false)
        }
      }
    )
    const timer = window.setInterval(() => {
      if (document.hidden) {
        return
      }
      const tick = version.current
      void api
        .resourceHealth?.()
        .then((health) => {
          if (tick === version.current) {
            setSnapshot((current) => current && { ...current, health })
          }
        })
        .catch(() => undefined)
    }, 30_000)
    return () => {
      generation.current++
      window.clearInterval(timer)
    }
  }, [api])

  async function run(kind?: ResourceCleanupKind): Promise<void> {
    if (!api.resources || busy) {
      return
    }
    const current = ++version.current
    setBusy(true)
    try {
      const result = await api.resources(
        kind && snapshot ? { kind, revision: snapshot[kind].revision } : undefined
      )
      if (current === version.current) {
        setSnapshot(result)
        setFailed(false)
      }
    } catch {
      if (current === version.current) {
        setFailed(true)
      }
    } finally {
      if (current === version.current) {
        version.current++
        setBusy(false)
      }
    }
  }
  const count = snapshot?.caches.count
  return (
    <SettingsGroup
      title={t('statusBar.resources.resourceManager', 'Resource Manager')}
      bodyClassName="rounded-[14px]! px-4 py-3.5"
      action={
        failed ? (
          <Button size="inlineText" variant="link-quiet" disabled={busy} onClick={() => void run()}>
            {t('components.settings.workspaceCleanup.retry', 'Try again')}
          </Button>
        ) : undefined
      }
    >
      <div aria-busy={busy}>
        <HealthWarnings health={snapshot?.health} />
        <CleanupRow
          title={t('resourceManager.cleanup.caches', 'Build caches')}
          detail={
            count === undefined
              ? '—'
              : count === 0
                ? t('resourceManager.cleanup.empty', 'No eligible caches in inactive workspaces')
                : count === 1
                  ? t(
                      'resourceManager.cleanup.single',
                      'Regenerable files from 1 inactive workspace'
                    )
                  : t(
                      'resourceManager.cleanup.multiple',
                      'Regenerable files from {{total}} inactive workspaces',
                      { total: count }
                    )
          }
          estimate={snapshot?.caches}
          label={t('resourceManager.cleanup.clearCaches', 'Clear caches')}
          busy={busy || failed}
          onClick={() => void run('caches')}
        />
        <CleanupRow
          title={t('resourceManager.cleanup.temporary', 'Temporary files')}
          detail={t(
            'resourceManager.cleanup.tempHelp',
            'Incomplete cache copies older than 24 hours'
          )}
          estimate={snapshot?.temporary}
          label={t('resourceManager.cleanup.clearFiles', 'Clear files')}
          busy={busy || failed}
          onClick={() => void run('temporary')}
        />
        <div
          role="status"
          className="mt-2.5 flex items-start gap-1.5 text-xs text-muted-foreground"
        >
          <ShieldCheck className="size-4 shrink-0" />
          {failed
            ? t('resourceManager.cleanup.failed', 'Could not refresh cleanup results. Try again.')
            : snapshot?.changed
              ? t(
                  'resourceManager.cleanup.changed',
                  'Some files changed or are in use. Check the updated sizes before trying again.'
                )
              : t(
                  'resourceManager.cleanup.safety',
                  'Source files and active workspaces stay intact. Shared APFS blocks may free less space.'
                )}
        </div>
      </div>
    </SettingsGroup>
  )
}
