import { useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  GripVertical,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Square
} from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ListeningButton } from './ListeningButton'
import { ListeningTranscript } from './ListeningTranscript'
import { ListeningActivity, ListeningMeter } from './ListeningStatus'
import { changeListening, useListening, type ActiveListening } from './listening-store'
import { evaluationLabel, evaluationControlLabel } from './listening-stage'
import { useListeningDrag } from './use-listening-drag'
import { useStartListening } from './use-start-listening'

function ListeningNotice({
  message,
  settings
}: {
  message?: string
  settings?: ActiveListening['settings']
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('listeningCopilot.issue', 'Listening issue')
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ListeningButton label={label}>
          <CircleAlert className="text-status-warning-foreground" />
        </ListeningButton>
      </PopoverTrigger>
      <PopoverContent side="top" sideOffset={10} aria-label={label}>
        <div className="scrollbar-sleek flex max-h-[50vh] flex-col gap-2 overflow-auto text-sm">
          {message && <p className="select-text [overflow-wrap:anywhere]">{message}</p>}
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
                      t(
                        'listeningCopilot.settingsError',
                        'Open Privacy & Security in System Settings to check access.'
                      )
                    )
                  )
              }}
            >
              {t('listeningCopilot.openSettings', 'Open System Settings')}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ListeningCaption({ session }: { session: ActiveListening }): React.JSX.Element {
  const t = useTranslate()
  const { startup, preview, status, run } = session
  if (startup) {
    return (
      <>
        <progress
          data-listening-progress=""
          aria-label={startup.label}
          max={100}
          value={startup.percent}
        />
        <span className="tabular-nums">{startup.detail}</span>
      </>
    )
  }
  if (session.phase === 'starting') {
    return <>{status || t('listeningCopilot.preparing', 'Preparing audio…')}</>
  }
  return <>{preview || status || <ListeningActivity run={run} />}</>
}

export function ListeningStrip({ id }: { id: string }): React.JSX.Element | null {
  const t = useTranslate()
  const launch = useStartListening()
  const thread = useListening((s) => s.threads[id])
  const active = useListening((s) => (s.active?.id === id ? s.active : null))
  const capsule = useListeningDrag(id)
  const [showSource, setShowSource] = useState(false)
  if (!thread) {
    return null
  }
  const { source, ai } = thread.session
  const settings = active?.settings ?? thread.settings
  const paused = active?.phase === 'paused'
  const control = active?.phase === 'live' && evaluationControlLabel(active.stage)
  const label = evaluationLabel(active ? active.stage : thread.stoppedStage)
  const liveText =
    active?.replyPreview || (active?.stage === 'provisional' ? active.preview : undefined)
  const issue = thread.failure ?? (settings ? active?.status : undefined)
  return (
    <div data-listening-layer="">
      <section
        ref={capsule}
        aria-label={t('listeningCopilot.strip', 'Listening controls')}
        data-listening-capsule=""
        data-evaluation={active?.stage}
        className="text-sm text-chat-foreground"
      >
        <span aria-hidden="true" data-listening-grip="" className="text-muted-foreground">
          <GripVertical className="size-4" />
        </span>
        <ListeningMeter session={active} stoppedElapsedMs={thread.stoppedElapsedMs} />
        <span data-listening-caption="" className="truncate text-muted-foreground" role="status">
          {label && (!active || !showSource) ? (
            liveText ? (
              <>
                {label} · <bdi>{liveText}</bdi>
              </>
            ) : (
              label
            )
          ) : active && !paused && !showSource ? (
            <ListeningCaption session={active} />
          ) : (
            `${source} · ${ai || t('listeningCopilot.onDevice', 'On device')}`
          )}
        </span>
        {(issue || settings) && <ListeningNotice message={issue} settings={settings} />}
        <div data-listening-actions="">
          {control && (
            <Button
              type="button"
              data-evaluation-control=""
              variant="ghost"
              size="xs"
              onClick={() => changeListening(id, active?.stage === 'delayed' ? 'cancel' : 'retry')}
            >
              {control}
            </Button>
          )}
          <ListeningTranscript id={id} />
          <ListeningButton
            label={t('listeningCopilot.float', 'Float')}
            disabled={!active}
            aria-pressed={!!active?.floating}
            onClick={() => changeListening(id, 'float')}
          >
            <PictureInPicture2 />
          </ListeningButton>
          <div data-listening-transport="">
            {active ? (
              <>
                <ListeningButton
                  label={
                    paused
                      ? t('listeningCopilot.resume', 'Resume listening')
                      : t('listeningCopilot.pause', 'Pause listening')
                  }
                  disabled={active.phase === 'starting'}
                  onClick={() => changeListening(id, paused ? 'resume' : 'pause')}
                >
                  {paused ? <Play /> : <Pause />}
                </ListeningButton>
                <ListeningButton
                  label={t('listeningCopilot.stop', 'Stop listening')}
                  onClick={() => changeListening(id, 'stop')}
                >
                  <Square />
                </ListeningButton>
              </>
            ) : (
              <ListeningButton
                label={t('listeningCopilot.restartListening', 'Restart listening')}
                onClick={() => void launch({ session: thread.session })}
              >
                <RotateCcw />
              </ListeningButton>
            )}
          </div>
          <ListeningButton
            label={
              showSource
                ? t('listeningCopilot.showLive', 'Show live caption')
                : t('listeningCopilot.showSource', 'Show source and model')
            }
            variant="ghost-muted"
            disabled={!active || paused}
            aria-pressed={showSource}
            onClick={() => setShowSource(!showSource)}
          >
            {showSource ? <ChevronUp /> : <ChevronDown />}
          </ListeningButton>
        </div>
      </section>
    </div>
  )
}
