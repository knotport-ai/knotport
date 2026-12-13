import { useTranslate } from '@/i18n/use-translate'
// Compact waveform bar visualization with optional interactive scrubbing.
import { cn } from '@/lib/class-names'
import { displayVoiceWaveform } from './voice-transcription'

export function VoiceWaveform({
  samples,
  progress = 0,
  live = false,
  count = 32,
  onSeek,
  seekAriaLabel,
  seekValueText,
  className
}: {
  samples: readonly number[]
  progress?: number
  live?: boolean
  count?: number
  onSeek?: (nextProgress: number) => void
  seekAriaLabel?: string
  seekValueText?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const values = displayVoiceWaveform(samples, count)
  const clampedProgress = Math.max(0, Math.min(1, progress))

  return (
    <div
      data-voice-waveform=""
      data-live={live ? 'true' : undefined}
      className={cn('relative flex h-6 w-full shrink-0 min-w-0 items-center', className)}
    >
      <span aria-hidden="true" className="flex h-6 w-full items-center gap-[2px]">
        {values.map((sample, index) => {
          const played = live || (clampedProgress > 0 && index / values.length <= clampedProgress)
          const heightPercent = Math.round(Math.max(18, Math.min(100, sample * 100)))
          return (
            <span
              key={index}
              data-voice-waveform-bar=""
              data-played={played ? 'true' : undefined}
              style={{ height: `${heightPercent}%` }}
              className={cn(
                'min-w-[2px] flex-1 rounded-full transition-[height,background-color] duration-100 motion-reduce:transition-none',
                live ? 'bg-foreground/75' : played ? 'bg-foreground/90' : 'bg-foreground/30'
              )}
            />
          )
        })}
      </span>
      {onSeek ? (
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={clampedProgress}
          aria-label={seekAriaLabel ?? t('voice.seekPosition', 'Voice message position')}
          aria-valuetext={seekValueText}
          onChange={(event) => onSeek(Number(event.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : null}
    </div>
  )
}
