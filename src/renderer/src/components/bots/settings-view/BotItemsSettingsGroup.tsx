// Bot settings: whether the owner accepts each delivery before its item closes, and how long an untouched
// item waits before the Items tab moves it to Stale.
import { PackageCheck } from 'lucide-react'
import { BotItemStatusGlyph } from '../items/BotItemStatusGlyph'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOT_ITEMS_STALE_CHOICES as CHOICES,
  type Bot,
  type BotItemsStale
} from '../../../../../shared/bot-types'
import { botDeliveriesClose } from '../../../../../shared/bots/bot-delivery-policy'
import { BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import { BOT_ITEM_DEFAULT_STALE_DAYS } from '../../../../../shared/bots/bot-items'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { botHostTakes } from '../bot-host-capability'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

export function BotItemsSettingsGroup({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsInsetGroup title={t('bots.settingsView.items', 'Items')}>
      {/* An older host always asks for acceptance, and refuses the setting. */}
      {botHostTakes(bot, BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY) ? (
        <BotItemsDeliveriesRow bot={bot} update={update} />
      ) : null}
      <BotItemsStaleRow bot={bot} update={update} />
    </SettingsInsetGroup>
  )
}

function BotItemsDeliveriesRow({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('bots.settingsView.itemsDeliveries.title', 'Ask me to accept deliveries')
  return (
    <SettingsInsetRow
      icon={<PackageCheck />}
      title={title}
      detail={t(
        'bots.settingsView.itemsDeliveries.detail',
        'Off, an item closes when its result is delivered.'
      )}
      wrapDetail
      end={
        <Switch
          size="compact"
          className="after:absolute after:-inset-2"
          checked={!botDeliveriesClose(bot)}
          aria-label={title}
          onCheckedChange={(ask) => void update({ deliveries: ask ? 'ask' : 'close' })}
        />
      }
    />
  )
}

function BotItemsStaleRow({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element {
  const t = useTranslate()
  const value = bot.itemsStale ?? BOT_ITEM_DEFAULT_STALE_DAYS
  const title = t('bots.settingsView.itemsStale.shortTitle', 'Stale after')
  const choiceLabel = t('bots.settingsView.itemsStale.title', 'Mark items stale after')
  const label = (choice: BotItemsStale): string =>
    choice === 'never'
      ? t('bots.settingsView.itemsStale.never', 'Never')
      : t('bots.settingsView.itemsStale.days', '{{days}} days', { days: choice })
  return (
    <SettingsInsetRow
      icon={<BotItemStatusGlyph status="stale" size="menu" />}
      title={title}
      end={
        <Select
          value={String(value)}
          onValueChange={(next) => {
            const choice = CHOICES.find((entry) => String(entry) === next)
            if (choice !== undefined) {
              void update({ itemsStale: choice })
            }
          }}
        >
          <SelectTrigger size="xs" aria-label={choiceLabel}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHOICES.map((choice) => (
              <SelectItem key={choice} value={String(choice)}>
                {label(choice)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  )
}
