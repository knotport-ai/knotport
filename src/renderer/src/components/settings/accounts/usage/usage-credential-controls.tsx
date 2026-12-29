import type React from 'react'
import { Lock, LockOpen } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { HorizontalCollapse } from '../../../ui/collapse'
import { SwapLabel } from '../../../ui/swap-label'

/** Whether a credential is stored, in a slot that is as wide for either answer. */
export function SavedCredentialBadge({
  saved,
  savedLabel,
  missingLabel,
  className
}: {
  saved: boolean
  savedLabel: string
  missingLabel: string
  className?: string
}): React.JSX.Element {
  return (
    <SwapLabel
      active={saved ? 'saved' : 'missing'}
      options={{
        saved: (
          <Badge variant="secondary" className={className}>
            <Lock className="size-3" />
            {savedLabel}
          </Badge>
        ),
        missing: (
          <Badge variant="outline" className={className}>
            <LockOpen className="size-3" />
            {missingLabel}
          </Badge>
        )
      }}
    />
  )
}

/** Save or Replace in one button width, so storing the first credential does not move the field's edge. */
export function SaveCredentialLabel({
  saved,
  saveLabel,
  replaceLabel
}: {
  saved: boolean
  saveLabel: string
  replaceLabel: string
}): React.JSX.Element {
  return (
    <SwapLabel
      active={saved ? 'replace' : 'save'}
      align="center"
      options={{ replace: replaceLabel, save: saveLabel }}
    />
  )
}

/** Deletes a stored credential. It slides in after Save, and its spacing goes with it when it leaves. */
export function ForgetCredentialButton({
  present,
  className,
  ...props
}: React.ComponentProps<typeof Button> & { present: boolean }): React.JSX.Element {
  return (
    <HorizontalCollapse open={present}>
      <Button variant="ghost" size="xs" className={cn('ml-2 shrink-0', className)} {...props} />
    </HorizontalCollapse>
  )
}
