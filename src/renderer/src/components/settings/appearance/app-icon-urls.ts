import classicDayIconUrl from '../../../assets/app-icons/knotport-classic-day-preview.webp?url'
import classicNightIconUrl from '../../../assets/app-icons/knotport-classic-night-preview.webp?url'
import watercolorIconUrl from '../../../assets/app-icons/knotport-watercolor-preview.webp?url'
import blueIconUrl from '../../../assets/app-icons/knotport-blue-preview.webp?url'
import {
  CUSTOM_APP_ICON_ID,
  DEFAULT_APP_ICON_ID,
  normalizeAppIconId,
  type BuiltInAppIconId
} from '../../../../../shared/app-lifecycle/identity/app-icon'

export const APP_ICON_URLS = {
  classic: classicDayIconUrl,
  watercolor: watercolorIconUrl,
  blue: blueIconUrl
} satisfies Record<BuiltInAppIconId, string>

/** The built-in icon the app shows; a custom icon falls back to Classic, as main does when its file is gone. */
export function getBuiltInAppIconUrl(value: unknown, isDark = false): string {
  const id = normalizeAppIconId(value)
  const builtInId = id === CUSTOM_APP_ICON_ID ? DEFAULT_APP_ICON_ID : id
  if (builtInId === 'classic' && isDark) {
    return classicNightIconUrl
  }
  return APP_ICON_URLS[builtInId]
}
