// Settings › Bots › Archive inactive chats: Off, or how many quiet days move a side chat to History.
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES,
  normalizeBotChatAutoArchiveDays,
  type BotChatAutoArchiveDays
} from '../../../../shared/bots/bot-chat-auto-archive-days'

export function BotChatAutoArchiveSelect({
  value,
  onChange
}: {
  value: BotChatAutoArchiveDays
  onChange: (value: BotChatAutoArchiveDays) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = (days: BotChatAutoArchiveDays): string =>
    days === 0
      ? t('settings.bots.autoArchive.off', 'Off')
      : t('settings.bots.autoArchive.after', 'After {{days}} days', { days })
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => onChange(normalizeBotChatAutoArchiveDays(Number(next)))}
    >
      <SelectTrigger
        size="sm"
        className="w-44"
        aria-label={t('settings.bots.autoArchive.title', 'Archive inactive chats')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BOT_CHAT_AUTO_ARCHIVE_DAY_CHOICES.map((days) => (
          <SelectItem key={days} value={String(days)}>
            {label(days)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
