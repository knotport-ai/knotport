// One proposal, the same in the panel and in the Home Chat: what it is, why, how far it reaches, and
// the owner's answer. Accepting starts work; nothing here merges or sends.
import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalAutonomy, GoalProposalResponse } from '../../../../../shared/bots/bot-goals'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { openBotItem } from '../items/bot-item-open'
import { BotProposalEvidence } from './BotProposalEvidence'
import { blastRadiusText, proposalOutcome } from './bot-goal-copy'
import { respondToProposal } from './bot-goal-actions'

export function BotProposalCard({
  bot,
  proposal,
  autonomy,
  now,
  offline = false,
  className
}: {
  bot: Bot
  proposal: GoalProposalView
  /** What its goal may do; null when unknown, which asks before raising it. */
  autonomy: GoalAutonomy | null
  now: number
  offline?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const outcome = proposalOutcome(proposal, t)
  const answer = (response: GoalProposalResponse, allowDrafts = false): void => {
    setSending(true)
    void respondToProposal(bot, proposal.id, response, allowDrafts).then((sent) => {
      // Once sent, the host's own change replaces these buttons.
      if (!sent) {
        setSending(false)
      }
    })
  }
  const { itemUid } = proposal
  const prepared = proposal.prepState === 'ready' && itemUid !== null
  const disabled = sending || offline
  return (
    <article
      data-bot-proposal={proposal.id}
      aria-label={proposal.title}
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-lg bg-foreground/4 px-3 py-2.5',
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <p
          className={cn(
            'min-w-0 flex-1 text-[13px] leading-[18px] font-medium [overflow-wrap:anywhere]',
            outcome && 'text-muted-foreground'
          )}
        >
          {proposal.title}
        </p>
        {outcome ? (
          <span className="shrink-0 text-xs leading-[18px] text-muted-foreground">{outcome}</span>
        ) : null}
      </div>
      <p className="text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">
        {proposal.why}
      </p>
      <p
        className="flex min-w-0 items-start gap-1 text-xs leading-[18px] text-muted-foreground"
        title={t('bots.goals.radius.never', 'Nothing is merged or sent without you.')}
      >
        <ShieldCheck className="mt-[3px] size-3 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {blastRadiusText(proposal.blastRadius, t)}
        </span>
      </p>
      <BotProposalEvidence
        bot={bot}
        proposalId={proposal.id}
        count={proposal.evidenceCount}
        now={now}
      />
      {outcome ? null : confirming ? (
        <div className="mt-1 flex flex-col gap-1.5">
          <p className="text-xs leading-[18px]">
            {t(
              'bots.goals.draftsConfirm',
              'Start this one, and let this goal prepare drafts in a separate worktree from now on?'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            <Button size="xs" disabled={disabled} onClick={() => answer('auto_draft_next', true)}>
              {t('bots.goals.draftsAllow', 'Start and allow drafts')}
            </Button>
            <Button variant="ghost-muted" size="xs" onClick={() => setConfirming(false)}>
              {t('bots.goals.back', 'Back')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-x-0.5 gap-y-1">
          {prepared ? (
            <Button
              size="xs"
              className="mr-1"
              disabled={offline}
              onClick={() => openBotItem(bot, itemUid)}
            >
              {t('bots.goals.viewDraft', 'View draft')}
            </Button>
          ) : (
            <Button size="xs" className="mr-1" disabled={disabled} onClick={() => answer('accept')}>
              {t('bots.upNext.start', 'Start')}
            </Button>
          )}
          <Button
            variant="ghost-muted"
            size="xs"
            disabled={disabled}
            onClick={() => answer('not_now')}
          >
            {t('bots.goals.notNow', 'Not now')}
          </Button>
          <Button
            variant="ghost-muted"
            size="xs"
            disabled={disabled}
            onClick={() => answer('less_like_this')}
          >
            {t('bots.goals.lessLikeThis', 'Less like this')}
          </Button>
          {prepared ? null : (
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={disabled}
              onClick={() =>
                autonomy === null || autonomy === 'observe'
                  ? setConfirming(true)
                  : answer('auto_draft_next')
              }
            >
              {t('bots.goals.draftNextTime', 'Prepare drafts next time')}
            </Button>
          )}
        </div>
      )}
    </article>
  )
}
