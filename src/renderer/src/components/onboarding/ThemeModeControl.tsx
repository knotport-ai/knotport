import type React from 'react'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'

function ModeMiniWindow({ tone }: { tone: 'light' | 'dark' }): React.JSX.Element {
  const isDark = tone === 'dark'
  const bg = isDark ? '#0a0a0a' : '#ffffff'
  const sidebar = isDark ? '#171717' : '#fafafa'
  const border = isDark ? 'rgb(255 255 255 / 0.1)' : '#e5e5e5'
  const linePrimary = isDark ? '#e5e5e5' : '#171717'
  const lineMuted = isDark ? '#737373' : '#a3a3a3'
  return (
    <div className="flex size-full" style={{ background: bg }}>
      <div
        className="flex w-[30%] shrink-0 flex-col gap-1.5 p-2"
        style={{ background: sidebar, borderRight: `1px solid ${border}` }}
      >
        <span
          className="h-1 w-4/5 rounded-full"
          style={{ background: linePrimary, opacity: 0.7 }}
        />
        <span className="h-1 w-3/5 rounded-full" style={{ background: lineMuted, opacity: 0.5 }} />
        <span className="h-1 w-2/3 rounded-full" style={{ background: lineMuted, opacity: 0.35 }} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          className="flex h-3.5 items-center gap-1 px-2"
          style={{ borderBottom: `1px solid ${border}` }}
        >
          <span
            className="h-1 w-5 rounded-full"
            style={{ background: linePrimary, opacity: 0.65 }}
          />
          <span className="h-1 w-4 rounded-full" style={{ background: lineMuted, opacity: 0.3 }} />
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-2.5">
          <span
            className="h-1.5 w-3/4 rounded-full"
            style={{ background: linePrimary, opacity: 0.8 }}
          />
          <span
            className="h-1 w-1/2 rounded-full"
            style={{ background: lineMuted, opacity: 0.5 }}
          />
          <span
            className="h-1 w-2/3 rounded-full"
            style={{ background: lineMuted, opacity: 0.35 }}
          />
        </div>
      </div>
    </div>
  )
}

function ModePreview({ mode }: { mode: GlobalSettings['theme'] }): React.JSX.Element {
  if (mode === 'system') {
    return (
      <div className="relative size-full overflow-hidden">
        <div className="absolute inset-0">
          <ModeMiniWindow tone="light" />
        </div>
        <div className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
          <ModeMiniWindow tone="dark" />
        </div>
        <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
      </div>
    )
  }
  return <ModeMiniWindow tone={mode} />
}

/** The step's primary choice: System, Dark, or Light. */
export function ThemeModeControl({
  value,
  onChange
}: {
  value: GlobalSettings['theme']
  onChange: (theme: GlobalSettings['theme']) => void
}): React.JSX.Element {
  const t = useTranslate()
  const themes: {
    id: GlobalSettings['theme']
    label: string
    hint: string
    icon: typeof Monitor
  }[] = [
    {
      id: 'system',
      label: t('auto.components.onboarding.ThemeStep.827ea7b4a2', 'System'),
      hint: t('components.onboarding.theme.hints.system', 'Match OS'),
      icon: Monitor
    },
    {
      id: 'dark',
      label: t('auto.components.onboarding.ThemeStep.fa7b673ea9', 'Dark'),
      hint: t('components.onboarding.theme.hints.dark', 'Easy on the eyes'),
      icon: Moon
    },
    {
      id: 'light',
      label: t('auto.components.onboarding.ThemeStep.ad192706e6', 'Light'),
      hint: t('components.onboarding.theme.hints.light', 'Bright & crisp'),
      icon: Sun
    }
  ]

  return (
    <RadioGroup
      aria-label={t('components.onboarding.theme.looks.colorMode', 'Color mode')}
      value={value}
      onValueChange={(next) => {
        if (next === 'system' || next === 'dark' || next === 'light') {
          onChange(next)
        }
      }}
      layout="cards3"
    >
      {themes.map(({ id, label, hint, icon: Icon }) => {
        const selected = value === id
        return (
          <RadioGroupItem key={id} value={id} variant="media">
            <div
              aria-hidden
              className="h-28 border-b border-border bg-muted/40 p-3 transition-colors group-data-[state=checked]:bg-muted/70"
            >
              <div className="size-full overflow-hidden rounded-lg border border-border shadow-xs">
                <ModePreview mode={id} />
              </div>
            </div>
            <div className="flex flex-col gap-1 px-4 py-3.5">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Icon className="size-4 text-muted-foreground" />
                <span>{label}</span>
                <span
                  className={cn(
                    'ml-auto grid size-4 shrink-0 place-items-center rounded-full border transition-colors',
                    selected ? 'border-foreground bg-foreground text-background' : 'border-input'
                  )}
                >
                  {selected ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{hint}</p>
            </div>
          </RadioGroupItem>
        )
      })}
    </RadioGroup>
  )
}
