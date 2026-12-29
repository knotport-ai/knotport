// A bot's 💡 in the palette: a Superagent counts what its briefings ask to decide.
import { useTranslate } from '@/i18n/use-translate'
import type { BotRef } from '@/lib/bot-hosts'
import { useBotBriefed, useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import { UpNextIcon } from './BotUpNextCount'

export function BotPaletteUpNext({ bot }: { bot: BotRef }): React.JSX.Element | null {
  const t = useTranslate()
  const briefed = useBotBriefed(bot)
  const count = useBotUpNextUnseen(bot) + briefed
  if (count === 0) {
    return null
  }
  return (
    <span
      className="flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums"
      aria-label={
        briefed > 0
          ? t('bots.palette.briefed', '{{count}} proposals to decide', {
              count,
              defaultValue_one: '{{count}} proposal to decide'
            })
          : t('bots.palette.upNext', '{{count}} new suggestions', {
              count,
              defaultValue_one: '{{count}} new suggestion'
            })
      }
    >
      <UpNextIcon className="size-3" aria-hidden="true" />
      {count}
    </span>
  )
}
