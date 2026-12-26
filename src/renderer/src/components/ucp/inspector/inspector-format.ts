// Small formatters the Inspector sections share.
import { getIntlLocale } from '@/i18n/i18n'

/** A short local date such as "Dec 25, 2026", or null for a missing or unreadable time. */
export function formatInspectorDate(iso: string | null | undefined): string | null {
  const ms = iso ? Date.parse(iso) : Number.NaN
  if (!Number.isFinite(ms)) {
    return null
  }
  try {
    return new Intl.DateTimeFormat(getIntlLocale(), { dateStyle: 'medium' }).format(new Date(ms))
  } catch {
    return null
  }
}

/** Copies text with the app's clipboard bridge, or the browser's when the bridge is absent. */
export async function copyInspectorText(text: string): Promise<void> {
  const write = window.api?.ui?.writeClipboardText
    ? window.api.ui.writeClipboardText(text)
    : navigator.clipboard?.writeText(text)
  await Promise.resolve(write)
}
