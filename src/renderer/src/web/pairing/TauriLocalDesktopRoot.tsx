import { Suspense, useCallback, useEffect, useState } from 'react'
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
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

  return (
    <div
      className="flex min-h-dvh items-center justify-center bg-background/90 px-4 py-6 text-foreground"
      data-tauri-local-runtime="error"
    >
      <div className="flex w-full max-w-[460px] flex-col gap-4 rounded-lg border border-border bg-card p-5 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-destructive/30 bg-destructive/10 text-destructive">
            <AlertCircle size={18} aria-hidden />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold leading-6">
              {t('tauri.localRuntime.failedTitle', 'Local Knotport runtime unavailable')}
            </h1>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              {t(
                'tauri.localRuntime.failedDescription',
                'Knotport could not start its local desktop backend.'
              )}
            </p>
          </div>
        </div>
        <div className="rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs leading-5 text-muted-foreground break-words">
          {state.message}
        </div>
        <div className="flex justify-end">
          <Button type="button" onClick={() => void boot(true)}>
            <RotateCcw size={15} aria-hidden />
            {t('tauri.localRuntime.retry', 'Retry')}
          </Button>
        </div>
      </div>
    </div>
  )
}
