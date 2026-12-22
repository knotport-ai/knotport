// The frame and the answer handling shared by the owner's in-chat cards for what a Bot was asked to do.
import { useState } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotNonOwnerDecision,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'
import { botFaceSrc } from '../bots/bot-avatar-image'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'

export type SharedBotDecisionCardProps = {
  approval: SharedBotPendingApproval
  bot?: Bot | null
  compact?: boolean
  onRespond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
}

export function useSharedBotDecision({
  approval,
  onRespond
}: Pick<SharedBotDecisionCardProps, 'approval' | 'onRespond'>): {
  submitting: SharedBotNonOwnerDecision | null
  errorMessage: string | null
  submit: (decision: SharedBotNonOwnerDecision, guidance?: string) => Promise<void>
} {
  const t = useTranslate()
  const [submitting, setSubmitting] = useState<SharedBotNonOwnerDecision | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const submit = async (decision: SharedBotNonOwnerDecision, guidance?: string): Promise<void> => {
    if (submitting) {
      return
    }
    setSubmitting(decision)
    setErrorMessage(null)
    const fail = (reason: string | undefined): void => {
      const message =
        reason || t('people.chat.botApproval.failed', 'Could not send approval response.')
      setErrorMessage(message)
      toast.error(message)
    }
    try {
      const result = await onRespond({
        sessionId: approval.sessionId,
        promptId: approval.promptId,
        decision,
        ...(guidance ? { guidance } : {})
      })
      if (!result.ok) {
        fail(result.error)
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : undefined)
    } finally {
      setSubmitting(null)
    }
  }
  return { submitting, errorMessage, submit }
}

export function SharedBotDecisionButton({
  busy,
  busyLabel,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'type' | 'size'> & {
  busy: boolean
  busyLabel: string
}): React.JSX.Element {
  return (
    <Button type="button" size="xs" {...props}>
      {busy ? (
        <>
          <Loader2 className="size-3 animate-spin" aria-hidden />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </Button>
  )
}

export function SharedBotApprovalShell({
  approval,
  bot = null,
  compact = false,
  subtitle,
  errorMessage,
  children
}: Omit<SharedBotDecisionCardProps, 'onRespond'> & {
  subtitle: string
  errorMessage: string | null
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <SecuritySurface>
      <div
        role="region"
        aria-label={`${approval.botName} — ${subtitle}`}
        data-shared-bot-approval-card={approval.promptId}
        data-shared-bot-approval-kind={approval.kind}
        data-shared-bot-approval-session={approval.sessionId}
        className={cn(
          'flex flex-col gap-2 rounded-xl bg-muted/50 text-foreground',
          compact ? 'p-2.5' : 'px-3 py-2.5'
        )}
      >
        <div className="flex items-start gap-2">
          {bot ? (
            <BotAvatar bot={bot} className="mt-0.5 size-6 shrink-0" />
          ) : (
            <BotAvatarTile
              src={botFaceSrc(approval.botId)}
              fallback={botInitial(approval.botName)}
              className="mt-0.5 size-6 shrink-0 text-2xs"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate text-[13px] font-semibold leading-snug text-foreground">
                {approval.botName}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-medium text-muted-foreground">{subtitle}</div>
          </div>
        </div>
        {children}
        {errorMessage ? (
          <div role="alert" className="text-2xs text-destructive">
            {errorMessage}
          </div>
        ) : null}
      </div>
    </SecuritySurface>
  )
}
