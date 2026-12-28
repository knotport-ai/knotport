import type React from 'react'
import { Collapse } from '@/components/ui/collapse'

/**
 * Rows of a SettingsGroup that only apply while another setting is on. They slide open under it; each
 * row's divider belongs to the row, so it folds away with it and leaves no line behind.
 */
export function SettingsConditional({
  open,
  children
}: {
  open: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Collapse open={open} keepMounted>
      {children}
    </Collapse>
  )
}
