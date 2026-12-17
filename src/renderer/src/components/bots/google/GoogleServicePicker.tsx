import React, { useId } from 'react'
import { Switch } from '@/components/ui/switch'
import gmailLogo from '@/assets/google-products/gmail.svg'
import calendarLogo from '@/assets/google-products/calendar.svg'
import driveLogo from '@/assets/google-products/drive.svg'
import {
  GOOGLE_SERVICE_CHOICES,
  googleChoices,
  type GoogleServiceChoice
} from '../../../../../shared/google/google-scopes'
import { googleChoiceDescription, googleChoiceLabel } from './google-copy'

// Google's own product icons, in their brand colors.
const LOGOS: Record<GoogleServiceChoice, string> = {
  gmail: gmailLogo,
  calendar: calendarLogo,
  files: driveLogo
}

/** The logos for these choices, in order. */
export function googleChoiceLogos(choices: readonly GoogleServiceChoice[]): string[] {
  return choices.map((choice) => LOGOS[choice])
}

export function GoogleLogoStack({ logos }: { logos: readonly string[] }): React.JSX.Element {
  return (
    <span className="flex shrink-0 items-center gap-2">
      {logos.map((logo) => (
        <img key={logo} src={logo} className="size-5" alt="" />
      ))}
    </span>
  )
}

function Choice({
  choice,
  checked,
  onChange
}: {
  choice: GoogleServiceChoice
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className="group flex cursor-pointer items-center gap-3 px-2 py-3 hover:bg-accent"
    >
      <GoogleLogoStack logos={[LOGOS[choice]]} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{googleChoiceLabel(choice)}</span>
        <span className="text-xs text-muted-foreground">{googleChoiceDescription(choice)}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} tone="accent" />
    </label>
  )
}

/** Gmail, Calendar, Drive/Docs/Sheets. Name lookup comes with any of them, so it has no box. */
export function GoogleServicePicker({
  value,
  onChange,
  offered = GOOGLE_SERVICE_CHOICES
}: {
  value: readonly GoogleServiceChoice[]
  onChange: (next: GoogleServiceChoice[]) => void
  offered?: readonly GoogleServiceChoice[]
}): React.JSX.Element {
  return (
    <div className="-mx-2 divide-y divide-border/60">
      {offered.map((choice) => (
        <Choice
          key={choice}
          choice={choice}
          checked={value.includes(choice)}
          onChange={(checked) =>
            onChange(
              googleChoices(
                checked ? [...value, choice] : value.filter((entry) => entry !== choice)
              )
            )
          }
        />
      ))}
    </div>
  )
}
