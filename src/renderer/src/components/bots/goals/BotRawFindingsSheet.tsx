// Everything a goal's sources brought in, for an owner who wants to check its judgment. Read-only:
// signals archive themselves.
import { useTranslate } from '@/i18n/use-translate'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalView } from '../../../../../shared/bots/bot-goal-views'
import { BotFindingRow } from './BotProposalEvidence'
import { useBotFindings } from './use-bot-goals'

export function BotRawFindingsSheet({
  bot,
  goal,
  now,
  open,
  onOpenChange
}: {
  bot: Bot
  goal: Pick<GoalView, 'id' | 'title'>
  now: number
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { findings, failed } = useBotFindings(bot, { goalId: goal.id, raw: true }, open)
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent edge="none" className="sm:max-w-[440px]">
        <SheetHeader className="mr-6">
          <SheetTitle>
            {t('bots.goals.rawTitle', 'Signals for “{{title}}”', { title: goal.title })}
          </SheetTitle>
          <SheetDescription>
            {t(
              'bots.goals.rawDescription',
              'What its sources brought in, newest first. Signals are archived after 7–14 days without news.'
            )}
          </SheetDescription>
        </SheetHeader>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto scroll-stable px-3 pb-4">
          {failed ? (
            <p className="px-1 text-xs text-muted-foreground">
              {t('bots.goals.evidenceFailed', 'Could not read these signals.')}
            </p>
          ) : null}
          {findings?.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">
              {t(
                'bots.goals.rawEmpty',
                'Nothing yet. Only news since this goal began shows up here.'
              )}
            </p>
          ) : null}
          <ul>
            {findings?.map((finding) => (
              <BotFindingRow key={finding.id} bot={bot} finding={finding} now={now} />
            ))}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  )
}
