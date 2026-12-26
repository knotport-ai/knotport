import { Suspense, useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneAlertTriangle, DuotoneLockKeyhole } from '@/components/icons/duotone-icons'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import {
  bootstrapTauriLocalDesktopEnvironment,
  isTauriLocalRuntimeDisabled
} from './tauri-local-runtime'

type LocalDesktopState =
  | { kind: 'starting' }
  | { kind: 'ready' }
  | { kind: 'disabled' }
  | { kind: 'error'; message: string }

type TauriLocalDesktopRootProps = {
  shell: React.ComponentType
}

/**
 * Entry root for Tauri v2 desktop launches. Never renders the remote WebConnect pairing screen:
 * auto-connects to the supervised loopback runtime, showing a minimal translucent loading state
 * during startup or a local diagnostic retry card if the backend fails to boot.
 */
export function TauriLocalDesktopRoot({
  shell: ShellComponent
}: TauriLocalDesktopRootProps): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<LocalDesktopState>(() =>
    isTauriLocalRuntimeDisabled() ? { kind: 'disabled' } : { kind: 'starting' }
  )

  const boot = useCallback(async (restart: boolean): Promise<void> => {
    setState({ kind: 'starting' })
    const result = await bootstrapTauriLocalDesktopEnvironment({ restart })
    if (result.kind === 'ready') {
      setState({ kind: 'ready' })
      return
    }
    if (result.kind === 'disabled') {
      setState({ kind: 'disabled' })
      return
    }
    setState({ kind: 'error', message: result.message })
  }, [])

  useEffect(() => {
    if (isTauriLocalRuntimeDisabled()) {
      return
    }
    let cancelled = false
    void bootstrapTauriLocalDesktopEnvironment({ restart: false }).then((result) => {
      if (cancelled) {
        return
      }
      if (result.kind === 'ready') {
        setState({ kind: 'ready' })
      } else if (result.kind === 'disabled') {
        setState({ kind: 'disabled' })
      } else {
        setState({ kind: 'error', message: result.message })
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (state.kind === 'ready') {
    return (
      <Suspense fallback={<div className="min-h-dvh bg-transparent" />}>
        <ShellComponent />
      </Suspense>
    )
  }

  if (state.kind === 'disabled') {
    return <div className="min-h-dvh bg-transparent" data-tauri-local-runtime="disabled" />
  }

  if (state.kind === 'starting') {
    return (
      <div
        className="flex min-h-dvh items-center justify-center bg-transparent text-muted-foreground"
        data-tauri-local-runtime="starting"
      >
        <div className="flex items-center gap-2 text-sm">
          <Loader2 size={16} className="animate-spin" aria-hidden />
          <span>{t('tauri.localRuntime.starting', 'Starting Knotport…')}</span>
        </div>
      </div>
    )
  }

  const trimmedMessage = state.message.trim()
  const knownStartMessage =
    trimmedMessage.length > 0 &&
    (trimmedMessage === t('desktop.bridgeUnavailable', 'Tauri runtime bridge is unavailable.') ||
      trimmedMessage ===
        t(
          'desktop.bridgeTimeout',
          'Tauri IPC bridge (__TAURI__.core) did not initialize in time.'
        ) ||
      trimmedMessage ===
        t(
          'desktop.invalidLoopback',
          'Local Knotport runtime reported ready without valid loopback credentials.'
        ) ||
      /^Node\.js\s+\d+[^\n]*$/i.test(trimmedMessage))

  const failure = describeLoadFailure(
    state.message,
    t('emptyState.tauri.backendNoun', 'Knotport'),
    t,
    {
      title: t('emptyState.tauri.failedTitle', 'Couldn’t start Knotport'),
      preserveTitle: true,
      genericDescription: knownStartMessage
        ? trimmedMessage
        : t(
            'tauri.localRuntime.failedDescription',
            'Knotport could not start its local desktop backend.'
          )
    }
  )

  return (
    <div
      className="flex min-h-dvh flex-col bg-background px-4 py-6 text-foreground"
      data-tauri-local-runtime="error"
    >
      <EmptyState
        size="page"
        kind={failure.kind}
        picture={
          failure.kind === 'no-access' ? (
            <DuotoneLockKeyhole size={48} />
          ) : (
            <DuotoneAlertTriangle size={48} />
          )
        }
        title={failure.title}
        description={failure.description}
        secondaryAction={{
          label: t('emptyState.retry', 'Try again'),
          retry: true,
          onClick: () => void boot(true)
        }}
        details={knownStartMessage ? undefined : failure.details}
      />
    </div>
  )
}
