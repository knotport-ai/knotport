export const APP_ICON_OPTIONS = [
  { id: 'orange', label: 'Orange' },
  { id: 'caramel', label: 'Caramel' },
  { id: 'coral', label: 'Coral' },
  { id: 'glacier', label: 'Glacier Blue' },
  { id: 'milk', label: 'Milk White' },
  { id: 'quiet', label: 'Quiet' }
] as const

export type AppIconId = (typeof APP_ICON_OPTIONS)[number]['id']
export const DEFAULT_APP_ICON_ID: AppIconId = 'orange'

export function normalizeAppIconId(value: unknown): AppIconId {
  // Keep the old blue choice. Classic, watercolor and retired imports use the default
  // without ever resolving a stored path or touching the user's original file.
  if (value === 'blue') {
    return 'glacier'
  }
  return APP_ICON_OPTIONS.find(({ id }) => id === value)?.id ?? DEFAULT_APP_ICON_ID
}
