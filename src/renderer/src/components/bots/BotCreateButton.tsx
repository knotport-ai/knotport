// New bot's primary action, drawn like Create worktree's: spinner while busy, label, ⌘↩ hint.
import React from 'react'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { ButtonKeyHint } from '@/components/ui/ButtonKeyHint'
import { getScreenSubmitModifierLabel } from '@/lib/keyboard/screen-submit-shortcut'

export function BotCreateButton({
  busy,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'size' | 'variant'> & {
  busy?: boolean
}): React.JSX.Element {
  return (
    <Button size="sm" {...props}>
      {/* Caption-sized like Create worktree's label; Button owns its own type size. */}
      <BusyButtonLabel busy={Boolean(busy)}>
        <span className="text-xs">{children}</span>
      </BusyButtonLabel>
      <ButtonKeyHint modifierLabel={getScreenSubmitModifierLabel()} />
    </Button>
  )
}
