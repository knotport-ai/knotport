import type { OrchestrationDb } from '../../db/orchestration-db'
import { watchScheduleItems } from './items'
import type { Store } from '../../../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { ScheduleScanner } from './scanner'

export function installScheduleScanner(
  runtime: KnotportRuntimeService,
  store: Store,
  rates = runtime.getUsageRateLimits(),
  observe?: (db: OrchestrationDb) => (() => void) | undefined
) {
  let stopObserving: (() => void) | undefined
  let scanner: ScheduleScanner | undefined
  const refresh = () => scanner?.quotaChanged()
  const unsubscribeBots = runtime.onBotsWritten(() => {
    if (scanner?.status === 'paused') {
      refresh()
    }
  })
  const unsubscribeState = rates?.onStateChange(refresh)
  const unsubscribeUsage = rates?.onUsageChange(refresh)
  const unsubscribeSettings = store.onSettingsChanged((changes) => {
    if (
      'activeClaudeManagedAccountIdsByRuntime' in changes ||
      'activeCodexManagedAccountIdsByRuntime' in changes ||
      'antigravityChatAuth' in changes ||
      'botsEnabled' in changes ||
      'disabledTuiAgents' in changes ||
      'defaultTuiAgent' in changes ||
      'agentLaunchChoices' in changes ||
      'pausedAccounts' in changes ||
      'accountCooldowns' in changes ||
      'agentCmdOverrides' in changes
    ) {
      refresh()
    }
  })
  runtime.onScheduleDatabase = (db) => {
    scanner?.dispose()
    stopObserving?.()
    stopObserving = observe?.(db)
    scanner = new ScheduleScanner(db, async (prompt, signal, promptFor) => {
      const { generateScan } = await import('./generation')
      signal.throwIfAborted()
      return generateScan(runtime, store, prompt, signal, promptFor)
    })
  }
  const stopItems = watchScheduleItems(runtime, (inputs) => {
    if (!scanner && inputs.length) {
      const db = runtime.getOrchestrationDb()
      if (!scanner) {
        runtime.onScheduleDatabase?.(db)
      }
    }
    scanner?.replaceItems(inputs)
  })
  // Startup never creates a database for an empty profile. Its first future task binds on open.
  const startup = setTimeout(() => {
    if (!scanner) {
      try {
        const db = runtime.getExistingOrchestrationDb()
        if (db && !scanner) {
          runtime.onScheduleDatabase?.(db)
        }
      } catch {
        // A later successful open will bind the scanner.
      }
    }
  }, 3000)
  startup.unref()
  return () => {
    clearTimeout(startup)
    stopItems()
    stopObserving?.()
    runtime.onScheduleDatabase = undefined
    scanner?.dispose()
    unsubscribeBots()
    unsubscribeState?.()
    unsubscribeUsage?.()
    unsubscribeSettings()
  }
}
