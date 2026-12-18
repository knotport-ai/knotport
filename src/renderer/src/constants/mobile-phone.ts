export const MOBILE_PHONE_COMING_SOON = true

export function isMobilePageDisabled(view: string): boolean {
  return MOBILE_PHONE_COMING_SOON && view === 'mobile'
}
