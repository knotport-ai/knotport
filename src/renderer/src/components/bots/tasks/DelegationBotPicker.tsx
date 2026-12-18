import { ChevronDown } from 'lucide-react'
import { HostCombobox } from '@/components/host-picker/HostCombobox'
import { HOST_LIST_ROW_LIMIT } from '@/components/host-picker/bounded-host-list'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BotAvatar } from '../BotAvatar'
import { botAgentLabel } from '../bot-presentation'

export function DelegationBotPicker({
  bots,
  target,
  onChange,
  ariaLabel,
  placeholder,
  disabled
}: {
  bots: readonly Bot[]
  target: Bot | undefined
  onChange: (id: string) => void
  ariaLabel: string
  placeholder: string
  disabled: boolean
}) {
  const t = useTranslate()
  const selection = (
    <>
      {target && <BotAvatar bot={target} className="size-3.5" />}
      <span className="truncate">{target?.name ?? placeholder}</span>
    </>
  )
  // Keep the platform picker for small catalogs. Larger catalogs need search to reach every Bot.
  if (bots.length > HOST_LIST_ROW_LIMIT) {
    return (
      <HostCombobox
        inline
        ariaLabel={ariaLabel}
        disabled={disabled}
        value={target?.id ?? ''}
        onChange={onChange}
        placeholder={placeholder}
        searchPlaceholder={t('bots.palette.scopedPlaceholder', 'Search bots...')}
        emptyLabel={(query) =>
          t('components.native-chat.composer.noBotsMatch', 'No bots match "{{query}}"', { query })
        }
        overflowLabel={(count) =>
          t('settings.search.moreResults', '{{value0}} more · keep typing to narrow', {
            value0: count
          })
        }
        options={bots.map((bot) => ({
          id: bot.id,
          label: bot.name,
          detail: botAgentLabel(bot.agent),
          triggerContent: bot.id === target?.id ? selection : undefined
        }))}
      />
    )
  }
  return (
    <span className="relative inline-flex min-w-0 items-center gap-1.5 rounded-md bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground hover:bg-muted focus-within:ring-1 focus-within:ring-ring">
      {selection}
      <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
      <select
        aria-label={ariaLabel}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        disabled={disabled}
        value={target?.id ?? ''}
        onChange={(event) => onChange(event.target.value)}
      >
        {!target && (
          <option disabled value="">
            {placeholder}
          </option>
        )}
        {bots.map((bot) => (
          <option key={bot.id} value={bot.id}>
            {bot.name} · {botAgentLabel(bot.agent)}
          </option>
        ))}
      </select>
    </span>
  )
}
