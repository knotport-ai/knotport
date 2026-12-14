import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { antigravityListedFamilySelection } from '../../../../../acp/acp-dialects/antigravity-dialect'
import type { AgentSessionRecord } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'

/** A chat lists a leveled id's family with a level picker, so seed that row while the chat is at
 *  rest (#46913); without a saved listing to prove the family, the id stays. */
export async function seedListedAntigravityFamily(
  host: StructuredAgentSessionHost,
  record: AgentSessionRecord
): Promise<Readonly<Record<string, string>> | undefined> {
  const { sessionId, provider, lease, options: requested } = record
  const listed =
    provider === 'antigravity' ? host.deps.modelCatalog?.peek(sessionId)?.models : undefined
  const options = requested && listed && antigravityListedFamilySelection(requested, listed)
  if (!options) {
    return requested
  }
  // agy accepts the level id too, so a refused rewrite keeps it rather than failing the start.
  try {
    const { options: seeded } = await host.deps.store.replaceSessionOptions({
      sessionId,
      fence: lease.runtimeFence,
      options,
      now: Date.now()
    })
    host.reads.publishStatus(sessionId)
    return seeded
  } catch (error) {
    console.warn("[orchestration] kept a worker's Antigravity level id", sessionId, error)
    return requested
  }
}
