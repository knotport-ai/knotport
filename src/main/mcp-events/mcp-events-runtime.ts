// The runtime's one event inbox, in the process its automations and goals run in.
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { watchTeamPolicy } from '../knotport-profiles/cloud-auth/team-policy-watch'
import { onKnotportCloudSessionInvalidated } from '../knotport-profiles/cloud-session/profile-cloud-session-invalidation'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { cloudEventAccount, cloudEventConnections, cloudSignInHolds } from './cloud-event-account'
import { CloudEvents, type CloudEventsDeps } from './cloud-events'
import { mcpEventErrorCategory } from './mcp-event-failure'
import { McpEventInbox } from './mcp-event-inbox'

type EventRuntime = Pick<KnotportRuntimeService, 'mcpEvents'>

const inboxes = new WeakMap<EventRuntime, McpEventInbox>()
const clouds = new WeakMap<EventRuntime, { events: CloudEvents; stop: () => void }>()

export function runtimeMcpEvents(runtime: EventRuntime): McpEventInbox {
  let inbox = inboxes.get(runtime)
  if (!inbox) {
    inbox = new McpEventInbox({
      store: () => runtime.mcpEvents,
      // Loaded with the first connection: a host that takes no events never loads the MCP client.
      openSession: async (deps) => {
        const { McpEventSession } = await import('./mcp-event-session')
        // Loading it can take longer than the sign-in lasts.
        deps.signal.throwIfAborted()
        return McpEventSession.open(deps)
      },
      clientVersion: () => getAppEnvironment().getVersion()
    })
    inboxes.set(runtime, inbox)
  }
  return inbox
}

/** Follows the Knotport Cloud account this host is signed in to, for as long as it runs. */
export function startRuntimeCloudEvents(
  runtime: Pick<KnotportRuntimeService, 'mcpEvents' | 'notifyNetworkAccessChanged'>,
  options: Pick<CloudEventsDeps, 'whenNetworkReady' | 'isFenced'>
): void {
  clouds.get(runtime)?.stop()
  const userDataPath = getProfileUserDataPath()
  const events = new CloudEvents({
    ...options,
    inbox: runtimeMcpEvents(runtime),
    account: () => cloudEventAccount(userDataPath),
    holds: (account) => cloudSignInHolds(userDataPath, account),
    connections: (account) => cloudEventConnections(userDataPath, account),
    enabled: process.env.KNOTPORT_CLOUD_EVENTS_DISABLED !== '1',
    onNetworkChanged: () => runtime.notifyNetworkAccessChanged(),
    onAccountChanged: () => runtime.notifyNetworkAccessChanged(true)
  })
  const stopWatching = [
    // A session the server revoked ends like a sign-out, though nobody signed out.
    onKnotportCloudSessionInvalidated(() => events.accountChanged()),
    // So does one the organization's policy no longer allows, or whose offline grace has run out.
    watchTeamPolicy(() => events.signInChanged())
  ]
  clouds.set(runtime, {
    events,
    stop: () => {
      for (const stop of stopWatching) {
        stop()
      }
      events.stop()
    }
  })
}

/** Null on a host that has not started them. */
export function runtimeCloudEvents(runtime: EventRuntime): CloudEvents | null {
  return clouds.get(runtime)?.events ?? null
}

/** At quit: saves each place, so the next start goes on from it. Nothing to do when none was used.
 *  Never rejects: a place that was not saved is only an older one to go on from. */
export async function stopRuntimeMcpEvents(runtime: EventRuntime): Promise<void> {
  clouds.get(runtime)?.stop()
  try {
    await inboxes.get(runtime)?.stop()
  } catch (error) {
    console.warn('[mcp-events] places were not saved on quit:', mcpEventErrorCategory(error))
  }
}
