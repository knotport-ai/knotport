// @protected-copy: preserve copy used by security settings.
import { Check } from 'lucide-react'
import { useState } from 'react'
import type React from 'react'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { FieldHintRow } from '../../ui/field-hint-row'
import { NoticeSlot } from '../../ui/notice-slot'
import { SwapLabel } from '../../ui/swap-label'
import { Switch } from '../../ui/switch'
import { SettingsDisabledControlTooltip } from './SettingsDisabledControlTooltip'
import { normalizeColor } from '@/lib/terminal/appearance/terminal-theme'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SettingScopeLabel } from '../host-scope/setting-scope-label'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

export { SettingsSegmentedControl } from './SettingsSegmentedControl'

type SettingsRowProps = {
  label: React.ReactNode
  description?: React.ReactNode
  /** Pass it even while empty when the row can fail: a declared error keeps its line under the label. */
  error?: string
  /** A line that is only there at times. Pass it while empty too, so it slides in under the label. */
  notice?: React.ReactNode
  control: React.ReactNode
  className?: string
  labelId?: string
  htmlFor?: string
  labelAccessory?: React.ReactNode
  alignTop?: boolean
  id?: string
  /** The setting the row edits; its declared scope labels the row while Settings shows another host. */
  setting?: keyof GlobalSettings
}

export function SettingsRow(props: SettingsRowProps): React.JSX.Element {
  const {
    label,
    description,
    error,
    notice,
    control,
    className,
    labelId,
    htmlFor,
    labelAccessory,
    alignTop,
    id,
    setting
  } = props
  const hasHint = Boolean(description) || 'error' in props
  const labelElement = (
    <Label id={labelId} htmlFor={htmlFor} className="select-text">
      {label}
    </Label>
  )
  return (
    <div
      id={id}
      data-settings-row=""
      className={cn(
        // A narrow host (a bot's right panel) puts the control under the label.
        'flex flex-wrap gap-x-4 gap-y-2',
        hasHint ? 'py-3' : 'py-2',
        alignTop ? 'items-start' : 'items-center justify-between',
        className
      )}
    >
      <div className={cn('min-w-0 grow basis-32', hasHint && 'space-y-0.5')}>
        {labelAccessory || setting ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {labelElement}
            {labelAccessory}
            <SettingScopeLabel setting={setting} />
          </div>
        ) : (
          labelElement
        )}
        {hasHint ? <FieldHintRow description={description} error={error} /> : null}
        {'notice' in props ? (
          <NoticeSlot open={Boolean(notice)}>
            <div className="pt-0.5 text-xs text-muted-foreground">{notice}</div>
          </NoticeSlot>
        ) : null}
      </div>
      <div className="max-w-full shrink-0">{control}</div>
    </div>
  )
}

// Both translations size one grid cell, including when only one wraps on a narrow page.
export function SettingsSaveFeedback({
  saved,
  hint,
  confirmation
}: {
  saved: boolean
  hint: string
  confirmation: string
}): React.JSX.Element {
  return (
    <SwapLabel
      active={saved ? 'saved' : 'hint'}
      options={{
        hint,
        saved: (
          <span className="flex items-start gap-1 text-foreground/80">
            <Check className="size-3.5 shrink-0 text-status-success" />
            {confirmation}
          </span>
        )
      }}
    />
  )
}

type SettingsSwitchRowProps = {
  label: React.ReactNode
  description?: React.ReactNode
  checked: boolean
  onChange: () => void
  className?: string
  ariaLabel?: string
  disabled?: boolean
  setting?: keyof GlobalSettings
}

export function SettingsSwitchRow({
  label,
  description,
  checked,
  onChange,
  className,
  ariaLabel,
  disabled,
  setting
}: SettingsSwitchRowProps): React.JSX.Element {
  return (
    <SettingsRow
      label={label}
      description={description}
      className={className}
      setting={setting}
      control={
        <Switch
          checked={checked}
          onCheckedChange={onChange}
          disabled={disabled}
          aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
        />
      }
    />
  )
}

type SettingsSubsectionHeaderProps = {
  title?: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  className?: string
}

export function SettingsSubsectionHeader({
  title,
  description,
  action,
  className
}: SettingsSubsectionHeaderProps): React.JSX.Element {
  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="space-y-1">
        {title != null ? (
          <h3 data-settings-group-heading="" className="text-settings-heading font-semibold">
            {title}
          </h3>
        ) : null}
        {description ? (
          <p className="text-settings-detail text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

type ColorFieldProps = {
  label: string
  description: string
  value: string
  fallback: string
  onChange: (value: string) => void
}

type NumberFieldProps = {
  label: string
  description?: string
  /** undefined renders the field empty — pair it with `placeholder` and `onClear` for an unset state. */
  value: number | undefined
  defaultValue?: number
  min: number
  max?: number
  step?: number
  integer?: boolean
  onChange: (value: number) => void
  /** When set, emptying the field clears the setting instead of snapping back to the current value. */
  onClear?: () => void
  /** With `onClear`, a typed 0 clears the setting like an empty field (0 means "automatic"). */
  clearOnZero?: boolean
  placeholder?: string
  suffix?: string
  className?: string
  disabled?: boolean
  disabledReason?: string
}

export function ColorField({
  label,
  description,
  value,
  fallback,
  onChange
}: ColorFieldProps): React.JSX.Element {
  const normalized = normalizeColor(value, fallback)

  return (
    <SettingsRow
      label={label}
      description={description}
      control={
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={normalized}
            onChange={(e) => onChange(e.target.value)}
            className="h-8 w-10 rounded-md border-0 bg-settings-control p-1 ring-1 ring-inset ring-settings-control-ring"
          />
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={fallback}
            className="w-32 text-xs"
          />
        </div>
      }
    />
  )
}

export function NumberField({
  label,
  description,
  value,
  defaultValue,
  min,
  max,
  step = 1,
  integer = false,
  onChange,
  onClear,
  clearOnZero = false,
  placeholder,
  suffix,
  className,
  disabled = false,
  disabledReason
}: NumberFieldProps): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState(Number.isFinite(value) ? String(value) : '')
  const [prevValue, setPrevValue] = useState(value)

  if (value !== prevValue) {
    setPrevValue(value)
    setDraft(Number.isFinite(value) ? String(value) : '')
  }

  const commit = (): void => {
    if (disabled) {
      return
    }
    const revert = (): void => setDraft(Number.isFinite(value) ? String(value) : '')
    const trimmed = draft.trim()
    const next = Number(trimmed)
    if (trimmed === '' || (clearOnZero && next === 0)) {
      if (!onClear) {
        // Empty input resets rather than committing zero.
        revert()
        return
      }
      setDraft('')
      // Re-blurring an already-empty field must not write the setting again.
      if (value !== undefined) {
        onClear()
      }
      return
    }
    if (Number.isFinite(next) && (!integer || Number.isSafeInteger(next))) {
      const clamped = max === undefined ? Math.max(min, next) : Math.min(max, Math.max(min, next))
      if (clamped !== value) {
        onChange(clamped)
      }
      setDraft(String(clamped))
    } else {
      revert()
    }
  }

  return (
    <SettingsRow
      className={className}
      label={label}
      description={
        description || defaultValue !== undefined ? (
          <>
            {description}
            {defaultValue !== undefined ? (
              <span className="ml-1 text-muted-foreground/70">
                {t('auto.components.settings.SettingsFormControls.b661b034ec', '· Default:')}{' '}
                {defaultValue}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      control={
        <div className="flex items-center gap-2">
          <SettingsDisabledControlTooltip reason={disabled ? disabledReason : undefined}>
            <Input
              type="number"
              disabled={disabled}
              min={min}
              max={max}
              step={step}
              aria-label={label}
              placeholder={placeholder}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commit()
                }
              }}
              className="number-input-clean w-24 tabular-nums"
            />
          </SettingsDisabledControlTooltip>
          {suffix ? <span className="shrink-0 text-xs text-muted-foreground">{suffix}</span> : null}
        </div>
      }
    />
  )
}
