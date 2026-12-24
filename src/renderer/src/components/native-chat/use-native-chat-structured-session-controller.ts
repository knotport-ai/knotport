import { useRef } from 'react'
import type { useNativeChatProvisionalLaunch } from './host-access/use-native-chat-provisional-launch'
import { useStructuredAgentSession } from './session/structured/use-structured-agent-session'
import type { NativeChatStructuredViewProps } from './native-chat-view-types'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { nativeChatQueueFollowUps } from '../../../../shared/native-chat/input/composer/native-chat-follow-up-behavior'
import type { NativeChatComposerHandle } from './composer/native-chat-composer-types'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatAwaitedPrompt } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import { useAppStore } from '@/store/index'
import { useNativeChatRewindHost } from './messages/actions/use-native-chat-rewind-host'
import { useStructuredAgentSessionHostExecution } from '@/components/native-chat/session/status/structured-agent-session-status-hooks'

export function useNativeChatStructuredSessionController(
  props: Omit<NativeChatStructuredViewProps, 'mode'>,
  provisionalLaunch: ReturnType<typeof useNativeChatProvisionalLaunch>,
  botChat = false
) {
  // The host's own word on whether the provider child has answered startup yet.
  const hostExecution = useStructuredAgentSessionHostExecution(props.sessionId, props.target)
  const activeAgent = hostExecution.agent ?? props.agent
  const activeProps = activeAgent === props.agent ? props : { ...props, agent: activeAgent }
  const paneKey = chatPaneKey(props.sessionId)
  // Chat-wide preference; an alternate send flips it for one message.
  const queueFollowUps = useAppStore((store) => nativeChatQueueFollowUps(store.settings))
  const composerRef = useRef<NativeChatComposerHandle>(null)
  // Paste target for a custom answer.
  const questionAnswerInputRef = useRef<HTMLTextAreaElement>(null)
  const { rewindHost, focusComposer } = useNativeChatRewindHost(activeProps, composerRef)
  const controller = useStructuredAgentSession({
    ...activeProps,
    // Why: Stop and a queued card's Edit give text back to the conversation's draft, as the composer keeps it.
    composerScopeKey: structuredAgentSessionDraftScopeKey(props.sessionId),
    botChat,
    queueFollowUps,
    hostStopping: hostExecution.stopping,
    hostOptionStamp: hostExecution.optionStamp,
    providerStarting: hostExecution.phase === 'starting',
    // A start's own verdict (a signed-out agent) exists only once that start is proven.
    providerRunning: hostExecution.phase === 'ready',
    rewind: rewindHost,
    transportEnabled: provisionalLaunch.transportEnabled,
    ...(provisionalLaunch.launch ? { launch: provisionalLaunch.launch } : {})
  })
  return { hostExecution, paneKey, composerRef, questionAnswerInputRef, focusComposer, controller }
}

/** The transcript and its user actions read the same journal and submissions. */
export function structuredTranscriptState(
  controller: ReturnType<typeof useStructuredAgentSession>
) {
  return {
    journalItems: controller.journalItems,
    journalSubmissions: controller.submissions,
    journalLatestTurn: controller.latestTurn,
    journalHostWork: controller.hostWork,
    subagentRoster: controller.subagentRoster,
    timelineOutline: controller.timelineOutline,
    isWorking: controller.isWorking,
    workingStartedAt: controller.workingStartedAt,
    settledTurns: controller.settledTurns,
    turnActivity: controller.turnActivity
  }
}

/** The prompt the turn stands still for, for the transcript's status line. */
export function structuredAwaitedPrompt(
  prompt: AgentJournalRenderItem | null
): NativeChatAwaitedPrompt | null {
  return prompt
    ? {
        kind: prompt.body.kind === 'approval' ? 'approval' : 'question',
        since: prompt.observedAt
      }
    : null
}
