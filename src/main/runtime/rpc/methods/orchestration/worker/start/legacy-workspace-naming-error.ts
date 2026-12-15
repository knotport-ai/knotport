export const WORKSPACE_NAMING_DATA_ERROR =
  'Knotport could not load its workspace naming data. Update or reinstall Knotport, then retry.'

/** Recognize old dispatch failures so they can retry the recorded workspace creation. */
export function isWorkspaceNamingDataError(message: string | null): boolean {
  return (
    message === WORKSPACE_NAMING_DATA_ERROR ||
    message?.startsWith("Cannot find module 'emojibase-data/en/shortcodes/emojibase.json'") === true
  )
}
