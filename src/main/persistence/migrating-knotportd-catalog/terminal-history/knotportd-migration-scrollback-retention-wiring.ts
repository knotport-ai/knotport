import type { Store } from '../../loading-store/store'
import {
  listKnotportdMigrationSourceCutovers,
  setKnotportdMigrationJournalChangeListener
} from '../cutover-journals/knotportd-migration-cutover-journal'

export function installKnotportdMigrationScrollbackRetention(
  userDataPath: string,
  store: Pick<Store, 'syncKnotportdMigrationScrollbackRetention'>
): void {
  const sync = (path: string): void => {
    try {
      // Retain bytes until durable commit/abort; closed tabs must still upload on retry.
      const pending = listKnotportdMigrationSourceCutovers(path).filter(
        (cutover) => cutover.phase === 'source-fenced' || cutover.phase === 'destination-staged'
      )
      store.syncKnotportdMigrationScrollbackRetention(pending.map((cutover) => cutover.manifest))
    } catch (error) {
      // An unreadable journal keeps whatever is held; releasing on a guess could lose bytes.
      console.warn('[knotportd-migration] Could not sync scrollback retention:', error)
    }
  }
  setKnotportdMigrationJournalChangeListener(sync)
  sync(userDataPath)
}
