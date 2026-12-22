// The owner's Apple grants, kept in the one connector grant table so they outlive the app's window.
import { APPLE_GRANT_MODES, type AppleSource } from '../../shared/bots/apple-events'
import type { ConnectorGrantStore, GrantedFolder } from '../context-adapters/connector-grant-store'

/** Where a broker keeps its grants. Without one they last as long as the broker. */
export type AppleGrants = {
  /** When the owner's standing grant was written; null while there is none. */
  granted: (botId: string, source: AppleSource) => number | null
  grant: (botId: string, source: AppleSource) => void
  revoke: (botId: string, source: AppleSource) => void
  folders: (botId: string) => readonly GrantedFolder[]
  saveFolders: (botId: string, folders: readonly GrantedFolder[]) => void
}

/** `connected`: the owner connected a source for one bot, so the others may follow. */
export function appleGrantTable(
  store: () => ConnectorGrantStore,
  connected: (source: AppleSource) => void = () => {}
): AppleGrants {
  const write = (
    botId: string,
    source: AppleSource,
    change: { on?: boolean; folders?: readonly GrantedFolder[] }
  ) => {
    const table = store()
    table.transact(() => {
      const row = table.find(botId, source)
      const on = change.on ?? (row !== null && row.mode !== 'off')
      const folders = change.folders ?? row?.scope.folders
      table.put(botId, source, {
        mode: on ? APPLE_GRANT_MODES[source] : 'off',
        scope: folders && folders.length > 0 ? { folders } : {}
      })
    })
  }
  return {
    granted: (botId, source) => {
      const row = store().find(botId, source)
      return row && row.mode !== 'off' ? row.updatedAt : null
    },
    grant: (botId, source) => {
      write(botId, source, { on: true })
      connected(source)
    },
    revoke: (botId, source) => write(botId, source, { on: false }),
    folders: (botId) => store().find(botId, 'selected-folders')?.scope.folders ?? [],
    saveFolders: (botId, folders) => write(botId, 'selected-folders', { folders })
  }
}
