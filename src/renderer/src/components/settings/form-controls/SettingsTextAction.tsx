import type React from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '../../ui/button'

/** A row action set as text at the row's edge; `external` marks one that leaves the app. */
export function SettingsTextAction({
  external = false,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'variant' | 'size'> & {
  external?: boolean
}): React.JSX.Element {
  return (
    <Button type="button" variant="text-action" size="inline" {...props}>
      {children}
      {external ? <ArrowUpRight aria-hidden className="size-3.5 text-muted-foreground" /> : null}
    </Button>
  )
}
