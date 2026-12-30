// One proposal, the same in the panel and in the Home Chat: what it is, why, how far it reaches, and
// the owner's answer. Accepting starts work; nothing here merges or sends. It draws no box: its list
// puts a hairline between proposals, and its title follows the text size of the surface it is on.
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Check, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalAutonomy, GoalProposalResponse } from '../../../../../shared/bots/bot-goals'
import { proposalSnoozedUntil } from '../../../../../shared/bots/bot-goal-rollup-row'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { formatBotItemSnoozeTime } from '../items/bot-item-snooze-time'
import { openBotItem } from '../items/bot-item-open'
import { BotProposalAsk } from './BotProposalAsk'
import { BotProposalEvidence } from './BotProposalEvidence'
import { BotProposalItemLink } from './BotProposalItemLink'
import { BotProposalMoreMenu } from './BotProposalMoreMenu'
import { BotProposalReason } from './BotProposalReason'
import { proposalOutcome, proposalReachText, proposalStarted } from './bot-goal-copy'
import {
  canSnoozeProposal,
  proposalSnoozeUntil,
  respondToProposal,
  snoozeProposal
} from './bot-goal-actions'

// Choosing it in the menu takes the answers away, and focus with them.
const focusOnMount = (node: HTMLElement | null): void => node?.focus({ preventScroll: true })

export function BotProposalCard({
  bot,
  proposal,
  autonomy,
  now,
  offline = false
}: {
  bot: Bot
  proposal: GoalProposalView
  /** What its goal may do; null when unknown, which asks before raising it. */
  autonomy: GoalAutonomy | null
  now: number
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Set at once, where `sending` waits for a render: a second press in between sends nothing.
  const inFlight = useRef(false)
  const more = useRef<HTMLButtonElement>(null)
  const outcome = proposalOutcome(proposal, t)
  const { itemUid, coveredBy } = proposal
  const listed = useBots()
  const botOf = (id: string): Bot | undefined =>
    listed.find((entry) => entry.hostId === bot.hostId && entry.id === id)
  const executor = proposal.assigneeBotId ? botOf(proposal.assigneeBotId) : bot
  const covering = coveredBy && botOf(coveredBy.botId)
  const snoozedUntil = proposalSnoozedUntil(proposal, now)
  const aside =
    outcome ??
    (snoozedUntil === null
      ? null
      : t('bots.items.snooze.until', 'Snoozed until {{when}}', {
          when: formatBotItemSnoozeTime(snoozedUntil, now)
        }))
  const snoozeUntil = proposalSnoozeUntil(now)
  const setBusy = (busy: boolean): void => {
    inFlight.current = busy
    setSending(busy)
  }
  const answer = (response: GoalProposalResponse, allowDrafts = false): void => {
    // Checked here too: a menu opened before its host went away can still be pressed.
    if (offline || inFlight.current) {
      return
    }
    setBusy(true)
    void respondToProposal(bot, proposal.id, response, { allowDrafts }).then((sent) => {
      // Once sent, the host's own change replaces these buttons.
      if (!sent) {
        setBusy(false)
      }
    })
  }
  const snooze = (): void => {
    if (offline || inFlight.current) {
      return
    }
    setBusy(true)
    // Its answers stay: only the snooze was sent.
    void snoozeProposal(bot, proposal).then(() => setBusy(false))
  }
  const prepared = proposal.prepState === 'ready' && itemUid !== null
  const disabled = sending || offline
  const started = proposalStarted(proposal)
  const draftNextTime = (): void =>
    autonomy === null || autonomy === 'observe' ? setConfirming(true) : answer('auto_draft_next')
  const backToAnswers = (): void => {
    // The menu it was chosen in is drawn again first, so focus has somewhere to return to.
    flushSync(() => setConfirming(false))
    more.current?.focus({ preventScroll: true })
  }
  const draftsConfirm = t(
    'bots.goals.draftsConfirm',
    'Start this one, and let this goal prepare drafts in a separate worktree from now on?'
  )
  return (
    <article
      data-bot-proposal={proposal.id}
      aria-label={proposal.title}
      className="flex min-w-0 flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <p
          className={cn(
            'min-w-0 flex-1 text-sm leading-[max(18px,1.44em)] [overflow-wrap:anywhere]',
            outcome ? 'font-normal text-muted-foreground' : 'font-medium'
          )}
        >
          {proposal.title}
        </p>
        {aside ? (
          <span className="flex shrink-0 items-baseline gap-1 text-xs leading-[max(18px,1.5em)] text-muted-foreground tabular-nums">
            {started ? <Check className="size-3 self-center" aria-hidden /> : null}
            {aside}
            {coveredBy && covering ? (
              <>
                {' · '}
                <BotProposalItemLink
                  bot={covering}
                  itemUid={coveredBy.itemUid}
                  besideBotId={bot.id}
                />
              </>
            ) : null}
          </span>
        ) : null}
      </div>
      <BotProposalReason bot={bot} text={proposal.why} quiet={outcome !== null} />
      {outcome ? null : <BotProposalAsk proposal={proposal} />}
      {/* How far it would reach is for deciding, or for one that never ran. */}
      {started ? null : (
        <p
          className="flex min-w-0 items-start gap-1 text-xs leading-[max(18px,1.5em)] text-muted-foreground"
          title={t('bots.goals.radius.never', 'Nothing is merged or sent without you.')}
        >
          {/* Out by the icon's own blank edge, so its line starts where the text above does. */}
          <span className="-ml-[0.125em] flex h-[1lh] shrink-0 items-center" aria-hidden>
            <ShieldCheck className="size-3" />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {proposalReachText(proposal, executor?.name, t)}
          </span>
        </p>
      )}
      <BotProposalEvidence bot={bot} proposal={proposal} now={now} />
      {outcome ? null : confirming ? (
        <div
          ref={focusOnMount}
          role="group"
          aria-label={draftsConfirm}
          tabIndex={-1}
          className="mt-1 flex flex-col gap-1.5 outline-none"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              backToAnswers()
            }
          }}
        >
          <p className="text-xs leading-[max(18px,1.5em)]">{draftsConfirm}</p>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="xs-answer"
              disabled={disabled}
              onClick={() => answer('auto_draft_next', true)}
            >
              {t('bots.goals.draftsAllow', 'Go ahead and allow drafts')}
            </Button>
            <Button variant="ghost-muted" size="xs-answer" onClick={backToAnswers}>
              {t('bots.goals.back', 'Back')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-x-0.5 gap-y-1">
          {prepared ? (
            <Button
              size="xs-answer"
              className="mr-1"
              disabled={offline}
              onClick={() => openBotItem(bot, itemUid)}
            >
              {t('bots.goals.viewDraft', 'View draft')}
            </Button>
          ) : (
            <Button
              size="xs-answer"
              className="mr-1"
              disabled={disabled}
              onClick={() => answer('accept')}
            >
              {t('bots.goals.goAhead', 'Go ahead')}
            </Button>
          )}
          <Button
            variant="ghost-muted"
            size="xs-answer"
            disabled={disabled}
            onClick={() => answer('not_now')}
          >
            {t('bots.goals.notNow', 'Not now')}
          </Button>
          {canSnoozeProposal(proposal) && snoozedUntil === null && snoozeUntil !== undefined ? (
            <Button
              variant="ghost-muted"
              size="xs-answer"
              disabled={disabled}
              title={t('bots.goals.snoozeUntil', 'Snooze until {{when}}', {
                when: formatBotItemSnoozeTime(snoozeUntil, now)
              })}
              onClick={snooze}
            >
              {t('bots.items.snooze.menu', 'Snooze')}
            </Button>
          ) : null}
          <BotProposalMoreMenu
            ref={more}
            disabled={disabled}
            onDraftNextTime={prepared ? null : draftNextTime}
            onLessLikeThis={() => answer('less_like_this')}
          />
        </div>
      )}
    </article>
  )
}
