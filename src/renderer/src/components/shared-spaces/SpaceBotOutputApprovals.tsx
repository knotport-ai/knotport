import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import type { BotOutputProposal, SharedSpacesApi } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { SpaceRow, SpaceSectionTitle } from './space-rows'

/**
 * Outputs this computer's bots asked to post into the group. Only the bot owner's host holds them,
 * so only the person who answers for the bot sees Approve; members see the result once it posts.
 */
export function SpaceBotOutputApprovals({
  api,
  proposals,
  onDecided
}: {
  api: SharedSpacesApi
  proposals: readonly BotOutputProposal[]
  onDecided: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [busy, setBusy] = useState<string | null>(null)
  const waiting = proposals.filter(
    (proposal) =>
      proposal.state === 'pending' || proposal.state === 'publishing' || proposal.state === 'failed'
  )
  if (waiting.length === 0) {
    return null
  }

  const decide = async (proposal: BotOutputProposal, approve: boolean): Promise<void> => {
    setBusy(proposal.proposalId)
    try {
      const result = approve
        ? await api.approveBotOutput(proposal.proposalId)
        : await api.declineBotOutput(proposal.proposalId)
      if (result.state === 'published') {
        toast.success(
          t('sharedSpaces.botOutput.posted', '{{name}} is shared in {{group}}', {
            name: result.name,
            group: result.spaceTitle
          })
        )
      } else if (result.state === 'failed') {
        toast.error(collaborationErrorMessage({ code: result.error }, t, 'file'))
      }
    } catch (error) {
      toast.error(collaborationErrorMessage(error, t, 'file'))
    } finally {
      setBusy(null)
      onDecided()
    }
  }

  return (
    <SecuritySurface>
      <section
        aria-label={t('sharedSpaces.botOutput.section', 'Bot results waiting for you')}
        className="flex flex-col gap-1 rounded-lg bg-settings-surface-subtle px-2 py-2"
      >
        <SpaceSectionTitle>
          {t('sharedSpaces.botOutput.title', 'Waiting for your approval')}
        </SpaceSectionTitle>
        {waiting.map((proposal) => {
          const working = busy === proposal.proposalId || proposal.state === 'publishing'
          const detail = [
            t('sharedSpaces.botOutput.wants', '{{bot}} wants to post this for every member', {
              bot: proposal.botName
            }),
            formatFileSize(proposal.sizeBytes),
            proposal.note
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <div key={proposal.proposalId} data-bot-output={proposal.proposalId}>
              <SpaceRow
                className="min-h-10 px-0 py-1 hover:before:bg-transparent"
                leading={
                  <CarriedBotAvatar
                    name={proposal.botName}
                    className="size-5 rounded-[5px] text-3xs"
                  />
                }
                title={proposal.name}
                detail={
                  proposal.state === 'failed'
                    ? t('sharedSpaces.botOutput.failed', 'Posting failed: {{reason}}', {
                        reason: collaborationErrorMessage({ code: proposal.error }, t, 'file')
                      })
                    : detail
                }
              />
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={working}
                  onClick={() => void decide(proposal, true)}
                >
                  {working ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {proposal.state === 'failed'
                    ? t('sharedSpaces.botOutput.retry', 'Try again')
                    : t('sharedSpaces.botOutput.approve', 'Approve and post')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={working}
                  onClick={() => void decide(proposal, false)}
                >
                  {t('sharedSpaces.botOutput.decline', 'Decline')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={working}
                  onClick={() =>
                    void api
                      .reviewBotOutput(proposal.proposalId)
                      .catch((error: unknown) =>
                        toast.error(collaborationErrorMessage(error, t, 'file'))
                      )
                  }
                >
                  {t('sharedSpaces.botOutput.review', 'Review')}
                </Button>
              </div>
            </div>
          )
        })}
      </section>
    </SecuritySurface>
  )
}
