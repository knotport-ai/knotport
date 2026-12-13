const RETIRED_JIRA_STORAGE_PREFIX = 'knotport.jira.'

/** Jira left core; drop the list, board and prompt preferences its Tasks view kept in this window. */
export function removeRetiredJiraStorage(storage: Storage = window.localStorage): void {
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
      (key): key is string => key?.startsWith(RETIRED_JIRA_STORAGE_PREFIX) === true
    )
    for (const key of keys) {
      storage.removeItem(key)
    }
  } catch {}
}
