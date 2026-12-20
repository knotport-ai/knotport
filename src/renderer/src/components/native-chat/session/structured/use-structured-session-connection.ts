import { useBotQueueHandoffs } from '../../queue/use-bot-queue-handoffs'
import { useNativeChatViewGuardRef } from '../../pane/ownership/native-chat-view-memory'
import type { StructuredAgentSessionViewArgs } from './structured-agent-session-view-contract'
import { useStructuredAgentSessionCommandMenu } from '../../composer/pickers/structured-agent-session-command-refresh'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useStructuredLegacyLaunchStop } from '@/lib/agent-session/launch/structured-agent-session-legacy-launch-stop'
import { useStructuredAgentSessionTransportState } from './use-structured-agent-session-transport-state'
import { useStructuredAgentSessionTransport } from './use-structured-agent-session-transport'
import { useSharedBotHeldMessages } from './delivery/shared-bot-held-messages'

export function useStructuredSessionConnection(args: StructuredAgentSessionViewArgs) {
  const { target, sessionId, agent, transportEnabled = true } = args
  const held = useSharedBotHeldMessages(target, sessionId)
  const transport = useStructuredAgentSessionTransport({
    sessionId,
    target,
    isVisible: args.isVisible,
    enabled: transportEnabled,
    readable: held.readable,
    agentName: structuredAgentLabel(agent)
  })
  const commandMenu = useStructuredAgentSessionCommandMenu(target, sessionId, transport.readVisible)
  // Kept with the tab: a command still in flight from a released view refuses a second one here.
  // Kept with the chat tab for this conversation and deleted when it settles, so replacements never pile up.
  const commandPending = useNativeChatViewGuardRef('command-pending', false)
  const legacyLaunchStop = useStructuredLegacyLaunchStop(sessionId)
  const state = useStructuredAgentSessionTransportState(transport.state, transportEnabled)
  const { items, held: handoffs } = useBotQueueHandoffs(sessionId, transport.state.epoch, state)
  // Keep command and send decisions on the unmodified host state. Only the transcript
  // and dock coordinate where an admitted card is drawn before handover.
  const transportState = { ...state, handoffs, transcript: { ...state, journalItems: items } }

  return { held, transport, commandMenu, commandPending, legacyLaunchStop, transportState }
}
