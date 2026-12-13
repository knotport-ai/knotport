import { isMac } from '@/app-shell/chrome/app-window-chrome'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'

/** Trackpad phases come from AppKit, so the gesture exists only in the macOS desktop app. */
export const historySwipeSupported = isMac && !isPairedWebClientWindow()
