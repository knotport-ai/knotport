import { Check, CircleAlert, Loader2, Play, Square } from 'lucide-react'
import { DictationGrapes } from '@/components/dictation/DictationGrapes'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../../ui/button'
import { Progress } from '../../ui/progress'
import {
  MICROPHONE_TEST_MAX_SECONDS,
  type VoiceMicrophoneTestHeard,
  type VoiceMicrophoneTestPhase
} from './use-voice-microphone-test'

const clock = (seconds: number): string => {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

type VoiceMicrophoneTestPanelProps = {
  phase: VoiceMicrophoneTestPhase
  heard: VoiceMicrophoneTestHeard | null
  level: number
  modelLabel: string | undefined
  microphoneError: (error: unknown) => string
  onStop: () => void
  onSkip: () => void
  onPlayAgain: () => void
  onTestAgain: () => void
}

export function VoiceMicrophoneTestPanel({
  phase,
  heard,
  level,
  modelLabel,
  microphoneError,
  onStop,
  onSkip,
  onPlayAgain,
  onTestAgain
}: VoiceMicrophoneTestPanelProps): React.JSX.Element {
  const t = useTranslate()
  const model = { model: modelLabel ?? '' }
  const hint = t(
    'components.settings.voice.micTest.hint',
    'Say a sentence the way you normally dictate.'
  )
  let content: React.ReactNode
  if (phase.kind === 'idle' || phase.kind === 'starting') {
    content = <p className="my-auto text-xs text-muted-foreground">{hint}</p>
  } else if (phase.kind === 'failed') {
    content = (
      <p className="my-auto flex items-center gap-2 text-xs text-destructive" role="alert">
        <CircleAlert className="size-3.5 shrink-0" />
        {microphoneError(phase.error)}
      </p>
    )
  } else if (phase.kind === 'recording') {
    content = (
      <>
        <div className="flex min-h-6 items-center gap-3">
          <span className="size-2 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
          <span className="text-xs tabular-nums">
            {t(
              'components.settings.voice.micTest.recording',
              'Recording {{elapsed}} of {{limit}}',
              {
                elapsed: clock(phase.seconds),
                limit: clock(MICROPHONE_TEST_MAX_SECONDS)
              }
            )}
          </span>
          <DictationGrapes level={level} active className="text-foreground" />
          <Button variant="outline" size="xs" className="ml-auto" onClick={onStop}>
            <Square />
            {t('components.settings.voice.micTest.stop', 'Stop')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </>
    )
  } else if (phase.kind === 'playing') {
    content = (
      <>
        <div className="flex min-h-6 items-center gap-3">
          <Play className="size-3.5 shrink-0" />
          <span className="text-xs tabular-nums">
            {t('components.settings.voice.micTest.playing', 'Playing back {{elapsed}}', {
              elapsed: clock(phase.seconds)
            })}
          </span>
          <Progress
            value={phase.total > 0 ? (phase.seconds / phase.total) * 100 : 0}
            className="h-1 min-w-24 flex-1"
          />
          <Button variant="ghost" size="xs" onClick={onSkip}>
            {t('components.settings.voice.micTest.skip', 'Skip')}
          </Button>
        </div>
        <HeardLine heard={heard} model={model} />
      </>
    )
  } else {
    content = (
      <>
        <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
          {phase.heardSpeech ? (
            <Check className="size-3.5 shrink-0 text-status-success" />
          ) : (
            <CircleAlert className="size-3.5 shrink-0 text-status-warning" />
          )}
          {/* The buttons move under the verdict where a long one would not fit beside them. */}
          <span className="min-w-0 flex-[1_1_8rem] text-xs font-medium">
            {phase.heardSpeech
              ? t('components.settings.voice.micTest.levelGood', 'Level looks good')
              : t(
                  'components.settings.voice.micTest.levelQuiet',
                  'Very quiet. Check the microphone or move closer.'
                )}
          </span>
          <span className="flex shrink-0 gap-1.5">
            <Button variant="ghost" size="xs" onClick={onPlayAgain}>
              <Play />
              {t('components.settings.voice.micTest.playAgain', 'Play again')}
            </Button>
            <Button variant="outline" size="xs" onClick={onTestAgain}>
              {t('components.settings.voice.micTest.testAgain', 'Test again')}
            </Button>
          </span>
        </div>
        <HeardLine heard={heard} model={model} />
      </>
    )
  }

  return (
    // One height for every state of the test: a row of controls over two lines of text, or over one line
    // when no model is there to say what it heard.
    <div className="rounded-lg bg-surface-inner px-3 py-2.5">
      <div className={cn('flex flex-col gap-2', modelLabel ? 'min-h-16' : 'min-h-12')}>
        {content}
      </div>
    </div>
  )
}

function HeardLine({
  heard,
  model
}: {
  heard: VoiceMicrophoneTestHeard | null
  model: { model: string }
}): React.JSX.Element | null {
  const t = useTranslate()
  if (heard === null) {
    return null
  }
  if (heard.kind === 'listening') {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
        {t('components.settings.voice.micTest.listening', '{{model}} is listening too…', model)}
      </p>
    )
  }
  if (heard.kind === 'failed') {
    return (
      <p className="text-xs text-muted-foreground">
        {t(
          'components.settings.voice.micTest.heardFailed',
          '{{model}} couldn’t transcribe the recording.',
          model
        )}
      </p>
    )
  }
  const words =
    heard.text ||
    t('components.settings.voice.micTest.heardNothing', 'No words. Try speaking louder.')
  return (
    <p className="line-clamp-2 text-xs" title={words}>
      <span className="text-muted-foreground">
        {t('components.settings.voice.micTest.heardLabel', '{{model}} heard', model)}
      </span>{' '}
      {words}
    </p>
  )
}
