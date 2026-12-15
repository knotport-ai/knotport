import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, PictureInPicture2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import { ListeningTranscript } from './ListeningTranscript'
import { ListeningStatus, ListeningActions } from './ListeningStatus'
import { changeListening, useListening } from './listening-store'
import { useStartListening } from './use-start-listening'

export function ListeningStrip({ id }: { id: string }): React.JSX.Element | null {
  const launch = useStartListening()
  const thread = useListening((s) => s.threads[id])
  const active = useListening((s) => (s.active?.id === id ? s.active : null))
  const capsule = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  // Reserve the measured height in the transcript, including wrapped actions and
  // consent errors. The scroll root and Jump to latest both end above the glass.
  useLayoutEffect(() => {
    const element = capsule.current
    const pane = element?.parentElement
    if (!element || !pane) {
      return
    }
    const measure = (): void => {
      pane.style.setProperty(
        '--listening-height',
        `${Math.ceil(element.getBoundingClientRect().height)}px`
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element, { box: 'border-box' })
    return () => {
      observer.disconnect()
      pane.style.removeProperty('--listening-height')
    }
  }, [id])
  if (!thread) {
    return null
  }
  const { source, ai } = thread.session
  const settings = active?.settings ?? thread.settings
  const text = `${source} · ${ai || 'On device'}`
  return (
    <section
      ref={capsule}
      data-collapsed={collapsed}
      aria-label={translate('listeningCopilot.strip', 'Listening controls')}
      className="listening-capsule absolute inset-x-2 bottom-2 z-10 mx-auto flex w-fit flex-col gap-1 text-sm text-chat-foreground"
    >
      <div className="flex flex-wrap items-center justify-center gap-1 text-xs text-muted-foreground">
        {active ? (
          <ListeningStatus session={active} detailed={!collapsed} />
        ) : (
          <span className="px-2 font-medium">
            {translate('listeningCopilot.stopped', 'Stopped')}
          </span>
        )}
        {active && <ListeningActions session={active} />}
        {active && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-pressed={!!active.floating}
            onClick={() => changeListening(active.id, 'float')}
          >
            <PictureInPicture2 />
            {translate('listeningCopilot.float', 'Float')}
          </Button>
        )}
        <ListeningTranscript id={id} />
        {!active && (
          <Button
            type="button"
            size="pill"
            variant="secondary"
            onClick={() => void launch({ session: thread.session })}
          >
            <RotateCcw />
            {translate('listeningCopilot.restartListening', 'Restart listening')}
          </Button>
        )}
        <Button
          size="icon-xs-round"
          type="button"
          variant="ghost"
          aria-label={
            collapsed
              ? translate('listeningCopilot.expand', 'Show Listening details')
              : translate('listeningCopilot.collapse', 'Hide Listening details')
          }
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronUp /> : <ChevronDown />}
        </Button>
      </div>
      {!collapsed && (
        <p title={text} className="truncate px-2 text-center text-xs text-muted-foreground">
          {active?.modelFailed
            ? `${text} · ${translate('listeningCopilot.retrying', 'Retrying on next speech')}`
            : text}
        </p>
      )}
      {!collapsed && active?.phase === 'live' && active.preview && (
        <p role="status" className="line-clamp-2 px-2 pb-0.5 [overflow-wrap:anywhere]">
          {translate('listeningCopilot.heard', 'Heard:')} “{active.preview}”
        </p>
      )}
      {thread.failure && (
        <p
          role="status"
          className="scrollbar-sleek max-h-16 overflow-y-auto px-2 text-xs text-muted-foreground [overflow-wrap:anywhere]"
        >
          {thread.failure}
        </p>
      )}
      {active?.startup && (
        <div className="flex w-full max-w-sm flex-col gap-1.5 text-xs">
          <div className="flex flex-wrap justify-between gap-x-2">
            <span>{active.startup.label}</span>
            <span className="tabular-nums text-muted-foreground">{active.startup.detail}</span>
          </div>
          <progress
            className="listening-progress"
            aria-label={active.startup.label}
            max={100}
            value={active.startup.percent}
          />
        </div>
      )}
      {active?.status && (
        <span
          role="status"
          className="scrollbar-sleek max-h-16 overflow-y-auto px-2 text-xs text-muted-foreground [overflow-wrap:anywhere]"
        >
          {active.status}
        </span>
      )}
      {settings && (
        <Button
          size="xs"
          variant="outline"
          type="button"
          onClick={() => {
            void window.api.developerPermissions
              .openSettings({ id: settings })
              .catch(() =>
                toast.error(
                  translate(
                    'listeningCopilot.settingsError',
                    'Open Privacy & Security in System Settings to check access.'
                  )
                )
              )
          }}
        >
          {translate('listeningCopilot.openSettings', 'Open System Settings')}
        </Button>
      )}
    </section>
  )
}
