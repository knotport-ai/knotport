import type { TuiAgent } from './tui-agent'

/** Agents served by a cloud API rather than a program on the host: only a bot connected to one on
 *  purpose runs them, so no generic chat menu offers them. */
export const CLOUD_BACKED_AGENTS = ['openai-dots'] as const satisfies readonly TuiAgent[]

export function isCloudBackedAgent(agent: string): boolean {
  return CLOUD_BACKED_AGENTS.some((entry) => entry === agent)
}
