import { useId, useState } from 'react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { BotAvatar } from '@/components/bots/BotAvatar'
import {
  buildHandoffTabTitle,
  type HandoffMatchReason,
  type HandoffTargetCandidate,
  type HandoffTargetResolution
} from '@/components/forward-message/handoff-target-matching'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { useAppStore } from '@/store'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

export type AgentSessionHandoffContext = {
  origin: ConversationOrigin
  targets: HandoffTargetResolution
  messageText: string
}

export function useHandoffDestinationSelection(
  open: boolean,
  request: { worktreeId: string; initialCwd?: string | null } | null,
  handoffContext: AgentSessionHandoffContext | null
) {
  const [targetPick, setTargetPick] = useState<{
    request: { worktreeId: string; initialCwd?: string | null } | null
    targetId: string
  } | null>(null)
  if (!open && targetPick) {
    setTargetPick(null)
  }
  const selectedTargetId =
    targetPick?.request === request
      ? targetPick.targetId
      : (handoffContext?.targets.recommendedTargetId ?? null)
  const selectedTarget = handoffContext
    ? (handoffContext.targets.bots.find((candidate) => candidate.id === selectedTargetId) ??
      handoffContext.targets.sessionWorker)
    : null
  return {
    selectedTargetId: selectedTargetId ?? handoffContext?.targets.sessionWorker.id ?? '',
    selectedTarget,
    effectiveWorktreeId: selectedTarget?.worktreeId ?? request?.worktreeId ?? null,
    effectiveInitialCwd: selectedTarget?.workspacePath || request?.initialCwd || undefined,
    selectTarget: (targetId: string) => setTargetPick({ request, targetId })
  }
}

export function attachLaunchedHandoffTab(args: {
  handoffContext: AgentSessionHandoffContext
  selectedTarget: HandoffTargetCandidate | null
  effectiveWorktreeId: string
  selectedAgent: TuiAgent
  tabId: string | null
  sessionId: string | null
}): void {
  const { handoffContext, selectedTarget, effectiveWorktreeId, selectedAgent, tabId, sessionId } =
    args
  const botTarget = selectedTarget?.kind === 'bot' ? selectedTarget.bot : null
  const now = Date.now()
  const entryId = sessionId ?? tabId ?? `handoff-${createNonSecureContextUuid()}`
  const title = buildHandoffTabTitle(
    handoffContext.messageText,
    botTarget?.name ?? null,
    getAgentLabel(selectedAgent)
  )
  useAppStore.getState().attachConversationTab(
    {
      id: entryId,
      originKind: handoffContext.origin.kind,
      accountId: handoffContext.origin.accountId,
      originId: handoffContext.origin.originId,
      conversationId: handoffContext.origin.conversationId ?? null,
      kind: 'agent-chat',
      title,
      worktreeId: effectiveWorktreeId,
      tabId,
      sessionId,
      agent: selectedAgent,
      botId: botTarget?.id ?? null,
      botHostId: botTarget?.hostId ?? null,
      botName: botTarget?.name ?? null,
      source: 'handoff',
      inheritedContext: true,
      createdAt: now,
      updatedAt: now
    },
    { activate: true }
  )
}

function matchReasonLabel(
  t: ReturnType<typeof useTranslate>,
  reason: HandoffMatchReason | null
): string | null {
  switch (reason) {
    case 'sender':
      return t('components.agentSessionContinuation.matchSender', 'Message author')
    case 'mentioned':
      return t('components.agentSessionContinuation.matchMentioned', 'Mentioned in message')
    case 'conversation-member':
      return t('components.agentSessionContinuation.matchMember', 'In this conversation')
    case 'conversation-title':
      return t('components.agentSessionContinuation.matchTitle', 'Conversation member')
    case 'project':
      return t('components.agentSessionContinuation.matchProject', 'Matches project')
    case 'specialty':
      return t('components.agentSessionContinuation.matchSpecialty', 'Matches specialty')
    case null:
      return null
  }
}

function SessionWorkerOption({ recommended }: { recommended: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <SelectItem value="session-worker" data-handoff-target-option="session-worker">
      <span className="flex min-w-0 items-center gap-1.5">
        <CopilotBotIcon
          className={
            recommended
              ? 'size-3.5 shrink-0 text-primary'
              : 'size-3.5 shrink-0 text-muted-foreground'
          }
        />
        <span className="truncate">
          {t('components.agentSessionContinuation.sessionWorker', 'Dedicated session worker')}
        </span>
        <span className="shrink-0 text-[11px] text-muted-foreground">
          {recommended
            ? t(
                'components.agentSessionContinuation.recommendedAttached',
                'Recommended · Attached to this chat'
              )
            : t('components.agentSessionContinuation.attachedToChat', 'Attached to this chat')}
        </span>
      </span>
    </SelectItem>
  )
}

export function HandoffDestinationField({
  disabled,
  targets,
  selectedTargetId,
  onSelectTarget
}: {
  disabled: boolean
  targets: HandoffTargetResolution
  selectedTargetId: string
  onSelectTarget: (targetId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  const sessionWorkerRecommended = targets.recommendedTargetId === targets.sessionWorker.id
  return (
    <div className="grid min-w-0 gap-1.5" data-handoff-destination-field="">
      <label id={labelId} className="text-[13px] font-medium">
        {t('components.agentSessionContinuation.destination', 'Worker')}
      </label>
      <Select disabled={disabled} value={selectedTargetId} onValueChange={onSelectTarget}>
        <SelectTrigger
          aria-labelledby={labelId}
          data-handoff-destination-trigger=""
          className="min-w-0 w-full"
          size="sm"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sessionWorkerRecommended ? <SessionWorkerOption recommended /> : null}
          {targets.bots.map((candidate) => {
            const isRecommended = candidate.id === targets.recommendedTargetId
            const reason = matchReasonLabel(t, candidate.matchReason)
            const detail = isRecommended
              ? reason
                ? t(
                    'components.agentSessionContinuation.recommendedWithReason',
                    'Recommended · {{reason}}',
                    { reason }
                  )
                : t('components.agentSessionContinuation.recommended', 'Recommended')
              : reason
            return (
              <SelectItem
                key={candidate.id}
                value={candidate.id}
                data-handoff-target-option={candidate.bot.id}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <BotAvatar
                    bot={candidate.bot}
                    className="size-4 shrink-0 rounded-[4px] text-3xs"
                  />
                  <span className="truncate">{candidate.bot.name}</span>
                  {detail ? (
                    <span className="shrink-0 text-[11px] text-muted-foreground">{detail}</span>
                  ) : null}
                </span>
              </SelectItem>
            )
          })}
          {!sessionWorkerRecommended ? <SessionWorkerOption recommended={false} /> : null}
        </SelectContent>
      </Select>
      <p className="text-[11px] text-muted-foreground">
        {t(
          'components.agentSessionContinuation.tabAttachNote',
          'Opens as a linked tab in this conversation.'
        )}
      </p>
    </div>
  )
}
