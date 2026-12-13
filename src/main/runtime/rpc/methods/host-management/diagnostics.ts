import { defineMethod } from '../../core'
import { toPairedMemoryReply } from '../../../../memory/memory-snapshot-paired-reply'
import { isTauriLocalDesktopWindow } from '../../callers/tauri-local-desktop-caller'

export const DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'diagnostics.memory',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, caller, callerScope }) => {
      // Paired machines get terminals only, as before; chat detail stays on this machine for now.
      const snapshot = await runtime.getMemorySnapshot()
      return caller?.kind === 'local-cli' ||
        caller?.kind === 'desktop' ||
        isTauriLocalDesktopWindow(callerScope)
        ? snapshot
        : toPairedMemoryReply(snapshot)
    }
  })
]
