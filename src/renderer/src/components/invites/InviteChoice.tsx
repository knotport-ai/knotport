// A short menu inside an invite window, such as how long a link works.
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { Translate } from '@/i18n/use-translate'

/** `none` stands for no limit: a menu item cannot hold an empty value. */
export const NO_USE_LIMIT = 'none'
const USE_LIMITS = [1, 5, 10, 25, 100]
const EXPIRY_DAYS = [1, 7, 30]

export function inviteExpiryChoices(t: Translate): InviteChoiceOption[] {
  return EXPIRY_DAYS.map((days) => ({
    value: String(days),
    label: t('invites.days', '{{count}} days', {
      count: days,
      defaultValue_one: '{{count}} day'
    })
  }))
}

export function inviteUseChoices(t: Translate): InviteChoiceOption[] {
  return [
    { value: NO_USE_LIMIT, label: t('invites.noLimit', 'No limit') },
    ...USE_LIMITS.map((uses) => ({
      value: String(uses),
      label: t('invites.people', '{{count}} people', {
        count: uses,
        defaultValue_one: '{{count}} person'
      })
    }))
  ]
}

export type InviteChoiceOption = { value: string; label: string }

export function InviteChoice({
  label,
  value,
  options,
  disabled,
  onChange
}: {
  label: string
  value: string
  options: readonly InviteChoiceOption[]
  disabled?: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 text-[13px] leading-[18px]">{label}</span>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger size="xs" surface="soft" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
