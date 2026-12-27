import { RefreshCw } from 'lucide-react'
import type React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type { EphemeralVmRuntimeRecord } from '../../../../../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { EPHEMERAL_VM_CLEANUP_STOPPED_ERROR } from '../../../../../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-destroy-result'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { useLoadFailureToast } from '@/hooks/use-load-failure-toast'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { ephemeralVmCleanupErrorText } from '@/runtime/ephemeral-vm/ephemeral-vm-error-copy'
import { Button } from '../../../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { EphemeralVmCleanupStopDialog } from './EphemeralVmCleanupStopDialog'
import { EphemeralVmRuntimeRow } from './EphemeralVmRuntimeRow'
import { CloudVmSetupGuide } from './CloudVmSetupGuide'

function hasCleanupFailed(runtime: EphemeralVmRuntimeRecord): boolean {
  return (
    runtime.cleanupStatus === 'failed' ||
    runtime.status === 'cleanup_failed' ||
    (runtime.status === 'cleaned' && runtime.sshTargetId !== undefined)
  )
}

function isCleanupRunning(runtime: EphemeralVmRuntimeRecord): boolean {
  return runtime.cleanupStatus === 'running' || runtime.status === 'cleanup_pending'
}

function hasCleanupStopped(runtime: EphemeralVmRuntimeRecord): boolean {
  return (
    runtime.cleanupStatus === 'failed' &&
    runtime.cleanupLastError === EPHEMERAL_VM_CLEANUP_STOPPED_ERROR
  )
}

export function getVisibleEphemeralVmRuntimes(
  runtimes: readonly EphemeralVmRuntimeRecord[]
): EphemeralVmRuntimeRecord[] {
  return runtimes
    .filter((runtime) => runtime.status !== 'cleaned' || runtime.sshTargetId !== undefined)
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

export function getEphemeralVmRuntimeStatusLabel(
  runtime: EphemeralVmRuntimeRecord,
  t: Translate = translate
): string {
  if (hasCleanupStopped(runtime)) {
    return t(
      'auto.components.settings.EphemeralVmRuntimesSection.cleanupStopped',
      'Cleanup stopped'
    )
  }
  if (hasCleanupFailed(runtime)) {
    return t('auto.components.settings.EphemeralVmRuntimesSection.cleanupFailed', 'Cleanup failed')
  }
  if (runtime.cleanupStatus === 'running' || runtime.status === 'cleanup_pending') {
    return t(
      'auto.components.settings.EphemeralVmRuntimesSection.cleanupRunning',
      'Cleanup running'
    )
  }
  if (runtime.status === 'provisioning') {
    return t('auto.components.settings.EphemeralVmRuntimesSection.provisioning', 'Provisioning')
  }
  if (runtime.cleanupStatus === 'disabled') {
    return t(
      'auto.components.settings.EphemeralVmRuntimesSection.cleanupDisabled',
      'Cleanup disabled'
    )
  }
  if (runtime.status === 'running') {
    return t('auto.components.settings.EphemeralVmRuntimesSection.running', 'Running')
  }
  if (runtime.status === 'failed') {
    return t('auto.components.settings.EphemeralVmRuntimesSection.failed', 'Failed')
  }
  return runtime.status
}

const NO_RUNTIMES: EphemeralVmRuntimeRecord[] = []
export const visibleRuntimes = createAsyncCache<EphemeralVmRuntimeRecord[]>()

async function readVisibleRuntimes(): Promise<EphemeralVmRuntimeRecord[]> {
  return getVisibleEphemeralVmRuntimes(await window.api.ephemeralVm.listRuntimes())
}

export function EphemeralVmRuntimesSection(): React.JSX.Element | null {
  const t = useTranslate()
  const list = useCachedAsync(visibleRuntimes, { host: 'local' }, readVisibleRuntimes)
  const loadFailure = (): string =>
    t(
      'auto.components.settings.EphemeralVmRuntimesSection.cloudVmLoadFailed',
      'Couldn’t load Cloud VM runtimes.'
    )
  const { refresh, recheck, reads } = list
  const runtimes = list.data ?? NO_RUNTIMES
  // With no runtimes to show, the failed row below says it instead.
  useLoadFailureToast(runtimes.length > 0 ? list.error : null, loadFailure)
  const isLoading = list.loading || list.refreshing
  // The read after which a quiet recheck failed; any later one that succeeds makes up for it.
  const [failedAfterRead, setFailedAfterRead] = useState<number | null>(null)
  // A list from an earlier visit, or one that can't be read any more, may offer to clean up a VM that
  // is gone or stop a cleanup that has ended.
  const listIsCurrent = list.upToDate && list.error === null && failedAfterRead !== reads
  const [cleaningId, setCleaningId] = useState<string | null>(null)
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const [pendingStopId, setPendingStopId] = useState<string | null>(null)
  const mountedRef = useMountedRef()

  // The cleanup may end by itself while the dialog asks, and then there is nothing left to stop.
  const pendingStop =
    runtimes.find(
      (runtime) =>
        runtime.id === pendingStopId && (isCleanupRunning(runtime) || cleaningId === runtime.id)
    ) ?? null
  if (pendingStopId !== null && !pendingStop) {
    setPendingStopId(null)
  }

  // Follows a change without the refresh button turning. Reads can overtake each other, and only the
  // latest one asked for counts.
  const reread = useCallback(async (): Promise<void> => {
    try {
      await recheck()
    } catch (error) {
      setFailedAfterRead(reads)
      throw error
    }
  }, [recheck, reads])
  const rereadOrSay = async (): Promise<void> => {
    // The next visit reads for itself.
    if (!mountedRef.current) {
      return
    }
    try {
      await reread()
    } catch {
      if (mountedRef.current) {
        toast.error(loadFailure())
      }
    }
  }

  const hasRunningLifecycle =
    runtimes.some((runtime) => isCleanupRunning(runtime) || runtime.status === 'provisioning') ||
    cleaningId !== null
  useEffect(() => {
    // A read someone can see is on its way, so a poll must not overtake it.
    if (!hasRunningLifecycle || isLoading) {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      await reread().catch(() => undefined)
      if (!cancelled) {
        timer = setTimeout(() => void poll(), 1_000)
      }
    }
    timer = setTimeout(() => void poll(), 1_000)
    return () => {
      cancelled = true
      if (timer) {
        clearTimeout(timer)
      }
    }
  }, [hasRunningLifecycle, isLoading, reread])

  const cleanupRuntime = async (runtime: EphemeralVmRuntimeRecord): Promise<void> => {
    setCleaningId(runtime.id)
    try {
      const cleaned = await window.api.ephemeralVm.cleanup({ runtimeId: runtime.id })
      if (hasCleanupStopped(cleaned)) {
        await rereadOrSay()
        return
      }
      if (hasCleanupFailed(cleaned)) {
        throw new Error(
          ephemeralVmCleanupErrorText(cleaned) ??
            t(
              'auto.components.settings.EphemeralVmRuntimesSection.cloudVmCleanupFailedToast',
              'Couldn’t clean up Cloud VM runtime.'
            )
        )
      }
      if (mountedRef.current) {
        toast.success(
          cleaned.cleanupStatus === 'disabled'
            ? t(
                'auto.components.settings.EphemeralVmRuntimesSection.cloudVmMarkedCleaned',
                'Marked Cloud VM runtime as cleaned.'
              )
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.cloudVmCleaned',
                'Cleaned up Cloud VM runtime.'
              )
        )
        await refresh()
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.cloudVmCleanupFailedToast',
                'Couldn’t clean up Cloud VM runtime.'
              )
        )
        await refresh()
      }
    } finally {
      if (mountedRef.current) {
        setCleaningId(null)
      }
    }
  }

  const copyCleanupCommand = async (runtime: EphemeralVmRuntimeRecord): Promise<void> => {
    try {
      const result = await window.api.ephemeralVm.getCleanupCommand({ runtimeId: runtime.id })
      const text = result.command
        ? `${result.command}\n\n# Cleanup payload:\n${result.payloadJson}`
        : result.payloadJson
      await window.api.ui.writeClipboardText(text)
      if (mountedRef.current) {
        toast.success(
          result.command
            ? t(
                'auto.components.settings.EphemeralVmRuntimesSection.copiedCleanupCommand',
                'Copied cleanup command.'
              )
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.copiedCleanupPayload',
                'Copied cleanup payload.'
              )
        )
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.copyCleanupFailed',
                'Couldn’t copy cleanup command.'
              )
        )
      }
    }
  }

  const forgetRuntime = async (runtime: EphemeralVmRuntimeRecord): Promise<void> => {
    try {
      await window.api.ephemeralVm.forgetRuntime({ runtimeId: runtime.id })
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.removeFromListFailed',
                'Couldn’t remove Cloud VM runtime from the list.'
              )
        )
      }
    }
    await rereadOrSay()
  }

  const stopCleanup = async (runtime: EphemeralVmRuntimeRecord): Promise<void> => {
    setStoppingId(runtime.id)
    try {
      await window.api.ephemeralVm.stopCleanup({ runtimeId: runtime.id })
      if (mountedRef.current) {
        setPendingStopId(null)
        await rereadOrSay()
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.EphemeralVmRuntimesSection.stopCleanupFailed',
                'Couldn’t stop Cloud VM cleanup.'
              )
        )
        await rereadOrSay()
      }
    } finally {
      if (mountedRef.current) {
        setStoppingId(null)
      }
    }
  }

  const hasRuntimes = runtimes.length > 0
  if (!hasRuntimes) {
    if (list.error === null) {
      return null
    }
    const failure = describeLoadFailure(
      list.error,
      t('emptyState.settings.cloudVmRuntimesNoun', 'Cloud VM runtimes'),
      t,
      {
        title: t('emptyState.settings.cloudVmRuntimesLoadFailed', 'Couldn’t load Cloud VM runtimes')
      }
    )
    return (
      <section
        className="scroll-mt-8 overflow-hidden rounded-settings-group bg-surface-raised shadow-surface-raised"
        data-settings-section="temporary-vm-runtimes"
      >
        <CloudVmSetupGuide />
        <div className="border-t border-settings-divider">
          <EmptyState
            size="row"
            kind={failure.kind}
            title={failure.title}
            description={failure.description}
            details={failure.details}
            primaryAction={{ retry: true, busy: isLoading, onClick: () => void refresh() }}
          />
        </div>
      </section>
    )
  }
  return (
    <section
      className="scroll-mt-8 overflow-hidden rounded-settings-group border border-border bg-settings-surface"
      data-settings-section="temporary-vm-runtimes"
    >
      <CloudVmSetupGuide
        refreshAction={
          hasRuntimes ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t(
                    'auto.components.settings.EphemeralVmRuntimesSection.cloudVmRefresh',
                    'Refresh Cloud VM runtimes'
                  )}
                  onClick={() => void refresh()}
                  busy={isLoading}
                  disabled={cleaningId !== null}
                >
                  <RefreshCw />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {t(
                  'auto.components.settings.EphemeralVmRuntimesSection.cca21fb369',
                  'Refresh cloud VMs'
                )}
              </TooltipContent>
            </Tooltip>
          ) : null
        }
      />
      {hasRuntimes ? (
        <div className="divide-y divide-settings-divider border-t border-settings-divider">
          {runtimes.map((runtime) => (
            <EphemeralVmRuntimeRow
              key={runtime.id}
              runtime={runtime}
              statusLabel={getEphemeralVmRuntimeStatusLabel(runtime, t)}
              cleanupFailed={hasCleanupFailed(runtime)}
              cleanupRunning={isCleanupRunning(runtime) || cleaningId === runtime.id}
              isStopping={stoppingId === runtime.id}
              disabled={
                isLoading ||
                !listIsCurrent ||
                (cleaningId !== null && cleaningId !== runtime.id) ||
                (stoppingId !== null && stoppingId !== runtime.id)
              }
              onCleanup={() => void cleanupRuntime(runtime)}
              onStopCleanup={() => setPendingStopId(runtime.id)}
              onCopyCleanupCommand={() => void copyCleanupCommand(runtime)}
              onForget={() => void forgetRuntime(runtime)}
            />
          ))}
        </div>
      ) : null}
      <EphemeralVmCleanupStopDialog
        runtime={pendingStop}
        isStopping={stoppingId !== null}
        disabled={!listIsCurrent}
        onCancel={() => setPendingStopId(null)}
        onConfirm={() => {
          if (pendingStop) {
            void stopCleanup(pendingStop)
          }
        }}
      />
    </section>
  )
}
