import { ContextAdapterRegistry } from './context-adapter-registry'
import { ContextApprovalQueue } from './context-approval-queue'
import { ContextDispatcher } from './context-dispatcher'
import { ContextIndexDb } from './context-index-db'
import { ContextVault } from './context-vault'
import { removeCopiedHostCredentials } from './context-vault-dedupe'
import { defaultHostCredentials } from './default-host-credentials'
import type { HostCredentials } from './host-credential-resolver'
import { GitHubContextAdapter } from './adapters/github-context-adapter'
import { GmailContextAdapter } from './adapters/gmail-context-adapter'
import { LinearContextAdapter } from './adapters/linear-context-adapter'
import { SlackContextAdapter } from './adapters/slack-context-adapter'
import { TimnehContextAdapter } from './adapters/timneh-context-adapter'

export type ContextAdapterRuntime = {
  vault: ContextVault
  /** The computer's own sign-ins, which the vault never copies. */
  host: HostCredentials
  indexDb: ContextIndexDb
  registry: ContextAdapterRegistry
  approvalQueue: ContextApprovalQueue
  dispatcher: ContextDispatcher
  gmailAdapter: GmailContextAdapter
  githubAdapter: GitHubContextAdapter
  linearAdapter: LinearContextAdapter
  slackAdapter: SlackContextAdapter
  timnehAdapter: TimnehContextAdapter
}

let sharedRuntime: ContextAdapterRuntime | null = null

export function createContextAdapterRuntime(options?: {
  dbPath?: string
  vaultRootDir?: string
  host?: HostCredentials
}): ContextAdapterRuntime {
  const vault = new ContextVault({ rootDir: options?.vaultRootDir })
  const host = options?.host ?? defaultHostCredentials()
  const indexDb = new ContextIndexDb(options?.dbPath)
  const registry = new ContextAdapterRegistry(indexDb, vault, host)
  const gmailAdapter = new GmailContextAdapter({ vault, host })
  const githubAdapter = new GitHubContextAdapter({ vault, host })
  const linearAdapter = new LinearContextAdapter({ vault, host })
  const slackAdapter = new SlackContextAdapter({ vault })
  const timnehAdapter = new TimnehContextAdapter({ vault })
  registry.register(gmailAdapter)
  registry.register(githubAdapter)
  registry.register(linearAdapter)
  registry.register(slackAdapter)
  registry.register(timnehAdapter)
  const approvalQueue = new ContextApprovalQueue({ indexDb, registry })
  const dispatcher = new ContextDispatcher(indexDb, registry, approvalQueue)
  return {
    vault,
    host,
    indexDb,
    registry,
    approvalQueue,
    dispatcher,
    gmailAdapter,
    githubAdapter,
    linearAdapter,
    slackAdapter,
    timnehAdapter
  }
}

export function getContextAdapterRuntime(): ContextAdapterRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createContextAdapterRuntime()
    const { vault, host } = sharedRuntime
    void removeCopiedHostCredentials(vault, host).catch((error: unknown) => {
      console.warn('[context] could not clear copied sign-ins from the vault', error)
    })
  }
  return sharedRuntime
}

export function peekContextAdapterRuntime(): ContextAdapterRuntime | null {
  return sharedRuntime
}

export function _setContextAdapterRuntimeForTests(runtime: ContextAdapterRuntime | null): void {
  if (sharedRuntime && sharedRuntime !== runtime) {
    sharedRuntime.indexDb.close()
  }
  sharedRuntime = runtime
}

export function _resetContextAdapterRuntimeForTests(): void {
  sharedRuntime?.indexDb.close()
  sharedRuntime = null
}
