// An agent's card (agent-card-contract.ts) from its own links.
import { botLinearWorkspaces, botSlackApps, type Bot } from '../bot-types'
import { AGENT_CARD_SERVICES, type AgentCard, type AgentCardService } from './agent-card-contract'

type CardSource = Pick<Bot, 'slack' | 'slackApps' | 'linear' | 'linearWorkspaces' | 'github'>

/** The card the hello carries for an agent; absent when it uses no service.
 *  `google`: one of the Google accounts it may use works (see ConnectorBotGoogle). */
export function agentCardOf(agent: CardSource, google = false): AgentCard | undefined {
  const on: Record<AgentCardService, boolean> = {
    github: agent.github !== null,
    slack: botSlackApps(agent).length > 0,
    linear: botLinearWorkspaces(agent).length > 0,
    google
  }
  const services = AGENT_CARD_SERVICES.filter((service) => on[service])
  return services.length > 0 ? { services } : undefined
}

/** The services of a card this app can name, in invite order. */
export function agentCardServices(card: AgentCard | undefined): AgentCardService[] {
  const named = new Set(card?.services ?? [])
  return AGENT_CARD_SERVICES.filter((service) => named.has(service))
}
