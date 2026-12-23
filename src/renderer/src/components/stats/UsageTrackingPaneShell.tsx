import type { ReactElement, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { Button } from '../ui/button'
import { Switch } from '../ui/switch'
import { SettingsTextAction } from '../settings/form-controls/SettingsTextAction'
import { StatsHeaderLine, StatsUpdatedRefresh } from './StatsHeaderLine'

type UsageFilterMenuProps<Value extends string> = {
  label: string
  value: Value
  options: readonly { value: Value; label: string }[]
  onValueChange: (value: Value) => void | Promise<void>
}

/** One filter in the header line, shown as its current value. */
export function UsageFilterMenu<Value extends string>({
  label,
  value,
  options,
  onValueChange
}: UsageFilterMenuProps<Value>): React.JSX.Element {
  const selected = options.find((option) => option.value === value)?.label ?? value
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="link-quiet"
          size="inline"
          aria-label={`${label}: ${selected}`}
        >
          {selected}
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(nextValue) => void onValueChange(nextValue as Value)}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type UsageTrackingPaneShellProps = {
  title: string
  failure?: string | null
  stateKnown?: boolean
  retry?: { label: string; onRefresh: () => void | Promise<void> }
  enableLabel: string
  onEnabledChange: (enabled: boolean) => void
} & (
  | {
      enabled: false
      disabledDescription: ReactNode
    }
  | {
      enabled: true
      updatedAt: number | null
      scanError: string | null
      isRefreshing: boolean
      hasData: boolean
      refreshAriaLabel: string
      refreshLabel: ReactNode
      filters: readonly ReactElement[]
      emptyMessage: ReactNode
      onRefresh: () => void | Promise<void>
      headerAction?: ReactNode
      children: ReactNode
    }
)

export function UsageTrackingPaneShell(props: UsageTrackingPaneShellProps): React.JSX.Element {
  const t = useTranslate()
  const trackingSwitch = (
    <span className="ml-1.5 flex items-center gap-2 text-foreground">
      <span aria-hidden>{t('stats.tracking', 'Tracking')}</span>
      <Switch
        checked={props.enabled}
        disabled={props.stateKnown === false}
        aria-label={props.enableLabel}
        onCheckedChange={props.onEnabledChange}
      />
    </span>
  )
  const failure = props.failure ? (
    <p role="alert" className="text-settings-detail text-destructive">
      {props.failure}
    </p>
  ) : null

  if (!props.enabled) {
    return (
      <section aria-label={props.title} className="space-y-1.5">
        <StatsHeaderLine actions={trackingSwitch}>
          <p>{props.disabledDescription}</p>
        </StatsHeaderLine>
        {failure}
        {props.failure && props.retry ? (
          <SettingsTextAction onClick={() => void props.retry?.onRefresh()}>
            {props.retry.label}
          </SettingsTextAction>
        ) : null}
      </section>
    )
  }

  return (
    <section aria-label={props.title} className="@container space-y-7">
      <div className="space-y-1.5">
        <StatsHeaderLine
          actions={
            <>
              <StatsUpdatedRefresh
                updatedAt={props.updatedAt}
                refreshing={props.isRefreshing}
                refreshLabel={props.refreshLabel}
                refreshAriaLabel={props.refreshAriaLabel}
                leadingAction={props.headerAction}
                onRefresh={() => void props.onRefresh()}
              />
              {trackingSwitch}
            </>
          }
        >
          {props.filters}
        </StatsHeaderLine>
        {props.scanError ? (
          <p className="text-settings-detail text-destructive">
            {t('stats.scanError', 'Last scan error: {{error}}', { error: props.scanError })}
          </p>
        ) : null}
        {failure}
      </div>
      {props.hasData ? (
        props.children
      ) : (
        <p className="text-settings-body text-muted-foreground">{props.emptyMessage}</p>
      )}
    </section>
  )
}
