// The runtime's one event inbox, in the process its automations and goals run in.
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mcpEventErrorCategory } from './mcp-event-failure'
import { McpEventInbox } from './mcp-event-inbox'

type EventRuntime = Pick<KnotportRuntimeService, 'mcpEvents'>

const inboxes = new WeakMap<EventRuntime, McpEventInbox>()

export function runtimeMcpEvents(runtime: EventRuntime): McpEventInbox {
  let inbox = inboxes.get(runtime)
  if (!inbox) {
    inbox = new McpEventInbox({
      store: () => runtime.mcpEvents,
      // Loaded with the first connection: a host that takes no events never loads the MCP client.
      openSession: async (deps) => {
        const { McpEventSession } = await import('./mcp-event-session')
        return McpEventSession.open(deps)
      },
      clientVersion: () => getAppEnvironment().getVersion()
    })
    inboxes.set(runtime, inbox)
  }
  return inbox
}

/** At quit: saves each place, so the next start goes on from it. Nothing to do when none was used.
 *  Never rejects: a place that was not saved is only an older one to go on from. */
export async function stopRuntimeMcpEvents(runtime: EventRuntime): Promise<void> {
  try {
    await inboxes.get(runtime)?.stop()
  } catch (error) {
    console.warn('[mcp-events] places were not saved on quit:', mcpEventErrorCategory(error))
  }
}
