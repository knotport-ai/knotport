import type React from 'react'
import { NoticeSlot } from '@/components/ui/notice-slot'

/**
 * Settings that only apply while another one is on. They slide open under it and shut again, and are
 * gone once shut, so they read and watch nothing while they don't apply. A row's divider belongs to the
 * row and folds away with it; any other space above the settings goes inside too, or it would jump.
 */
export function SettingsConditional({
  open,
  children
}: {
  open: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return <NoticeSlot open={open}>{children}</NoticeSlot>
}
