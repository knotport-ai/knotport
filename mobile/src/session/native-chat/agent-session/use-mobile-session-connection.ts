import { structuredChatTranscriptIdentity } from '../transcript/persistence/mobile-native-chat-transcript-store'
import { useRef } from 'react'
import { tuiAgentDisplayName } from '../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import type { MobileStructuredAgentSessionArgs } from './mobile-structured-agent-session-contract'
import { useMobileBotReplyRead } from './use-mobile-bot-reply-read'
import { useMobileStructuredAgentState } from './use-mobile-structured-agent-state'
import { useMobileStructuredAgentMutate } from './use-mobile-structured-agent-mutation'
import { useMobileNativeChatQueueFollowUps as useQueueFollowUps } from '../preferences/use-mobile-native-chat-queue-follow-ups'

export function useMobileSessionConnection(args: MobileStructuredAgentSessionArgs) {
  const {
    agent,
    client,
    pairedHostClient: paired,
    connected,
    sessionId,
    sourceIdentity = '',
    enabled,
    onSendError,
    hostSupport,
    onCommandsChanged
  } = args
  // Gate queueing by capability while accepting published cards from every host.
  const queueCapable = hostSupport?.queuedMessages === true
  const preference = useQueueFollowUps(client, connected && enabled, sessionId, paired, enabled)
  const sessionKey = structuredChatTranscriptIdentity(sourceIdentity, agent, sessionId)
  const commandPendingRef = useRef(false)
  const stateArgs = { client, sessionId, sessionKey, enabled, connected, onCommandsChanged }
  const { state, stateRef, queuedMessages, queuePause, olderPages, loadEarlier, savedAt } =
    useMobileStructuredAgentState(stateArgs)
  useMobileBotReplyRead(
    client,
    enabled && connected && args.botChat === true,
    sessionId,
    state.items
  )

  const mutate = useMobileStructuredAgentMutate({
    client,
    sessionId,
    enabled,
    stateRef,
    onSendError,
    ...(agent ? { agentName: tuiAgentDisplayName(agent) ?? agent } : {})
  })

  return {
    queueCapable,
    preference,
    sessionKey,
    commandPendingRef,
    stateArgs,
    state,
    stateRef,
    queuedMessages,
    queuePause,
    olderPages,
    loadEarlier,
    savedAt,
    mutate
  }
}
