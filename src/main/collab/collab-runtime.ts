// Connects shared Project work to the host: its Projects, mail, items, tasks, model and hooks.
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { setCollabHookPorts } from '../agent-hooks/collab-hook-ports'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { projectConsensusScopeFolder } from '../conversations/conversation-scope'
import { createDefaultCollabEvaluator } from '../people/private-copilot/private-copilot-conflict-evaluator'
import { resolvePrivateCopilotBot } from '../people/private-copilot/private-copilot-superagent'
import { sendCollabNotice } from './collab-agent-notice'
import { setDeferredCollabGateRetry } from './collab-decision-gates'
import type { CollabItems } from './collab-needs-you-bridge'
import { CollabService } from './collab-service'

const services = new WeakMap<KnotportRuntimeService, CollabService>()

function runtimeItems({ botItems }: KnotportRuntimeService): CollabItems {
  return {
    // The main items store, so the decision also reaches the phone's inbox.
    store: () => botItems.store(),
    changed: (items) => botItems.changed(items),
    onChanged: (listener) => botItems.ownerWatch.onChanged(listener),
    suppressMail: (uid) => botItems.ownerWatch.suppressMail(uid)
  }
}

export function collabServiceOf(runtime: KnotportRuntimeService): CollabService {
  const existing = services.get(runtime)
  if (existing) {
    return existing
  }
  const settings = () => {
    try {
      return runtime.requireStore().getSettings()
    } catch {
      return null
    }
  }
  const localBots = () => (runtime.bots.enabled() ? runtime.bots.list() : [])
  const service = new CollabService({
    projects: () => {
      try {
        return runtime.requireStore()
      } catch {
        return null
      }
    },
    folderOf: (projectId) => projectConsensusScopeFolder(projectId),
    evaluator: createDefaultCollabEvaluator({
      getRuntime: () => runtime,
      getSettings: settings,
      listLocalBots: localBots,
      get resolvers() {
        return runtime.getCommitMessageAgentEnvironmentResolvers()
      }
    }),
    db: () => runtime.getOrchestrationDb(),
    notify: (address, notice) => sendCollabNotice(runtime, address, notice),
    needsYou: {
      items: () => runtimeItems(runtime),
      botId: () => resolvePrivateCopilotBot(localBots())?.id ?? null,
      homeChatOf: (botId) => runtimeBotChats(runtime).ensure(botId, 'owner')
    }
  })
  services.set(runtime, service)
  return service
}

/** Called once the runtime is built: agent hooks and coordinator ticks reach the service from here,
 *  and conflicts the last run left open are held again. */
export function installCollabService(runtime: KnotportRuntimeService): void {
  const service = collabServiceOf(runtime)
  setCollabHookPorts(service)
  setDeferredCollabGateRetry((db) => service.retryDeferredGates(db))
  // Projects load with the persisted store, after this constructor returns.
  setImmediate(() => service.start()).unref()
}
