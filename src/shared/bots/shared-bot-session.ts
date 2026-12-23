import type { AgentSessionConversationView } from '../agent-session/lifecycle/leases/agent-session-conversation-view'

/** A bot's session in a People chat, group or Private Mode, which has no tab of its own. */
export type SharedBotSession = {
  sessionId: string
  agent: AgentSessionConversationView['provider']
}
