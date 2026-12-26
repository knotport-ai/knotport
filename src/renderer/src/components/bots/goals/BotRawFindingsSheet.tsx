// Everything a goal's sources brought in, for an owner who wants to check its judgment. Read-only:
// signals archive themselves.
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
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
  const { findings, failed, retry } = useBotFindings(bot, { goalId: goal.id, raw: true }, open)
  const loading = open && findings === null && !failed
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
          {loading ? (
            <div
              className="flex flex-col gap-2.5 px-1 py-2"
              role="status"
              aria-busy="true"
              aria-label={t('emptyState.goals.loadingSignals', 'Loading signals')}
            >
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ) : failed ? (
            <EmptyState
              size="row"
              kind="failed"
              title={t('emptyState.goals.loadSignalsFailed', 'Couldn’t load signals')}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                onClick: retry
              }}
              className="px-1 py-2"
            />
          ) : findings?.length === 0 ? (
            <EmptyState
              size="card"
              kind="first-use"
              title={t('emptyState.goals.noSignalsTitle', 'No signals yet')}
              description={t(
                'emptyState.goals.noSignalsDescription',
                'Only news since this goal began shows up here.'
              )}
              className="px-1 py-3"
            />
          ) : (
            <ul>
              {findings?.map((finding) => (
                <BotFindingRow key={finding.id} bot={bot} finding={finding} now={now} />
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
