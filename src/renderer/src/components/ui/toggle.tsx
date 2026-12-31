import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import * as TogglePrimitive from 'radix-ui/toggle'

import { cn } from '@/lib/class-names'

const toggleVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,box-shadow] outline-none hover:bg-muted hover:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=on]:bg-accent data-[state=on]:text-accent-foreground dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-transparent',
        outline:
          'border border-input bg-transparent shadow-xs hover:bg-accent hover:text-accent-foreground',
        // Why not bg-accent: on a light popover it is nearly the surface colour (STYLEGUIDE, list rows).
        // Why hover is text-only: a hover fill reads as a second selected segment.
        segmented:
          'bg-transparent text-muted-foreground transition-[color,background-color,box-shadow] hover:bg-transparent hover:text-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground dark:data-[state=on]:bg-accent',
        // Standalone toggle with a stronger pressed fill.
        // data-pressed lets a menu trigger, whose data-state names open, show the same pressed fill.
        chip: 'bg-status-wash text-badge-neutral transition-[color,background-color,box-shadow] hover:bg-foreground/6 hover:text-foreground data-[pressed=true]:bg-foreground/12 data-[pressed=true]:text-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground dark:hover:bg-accent/50 dark:data-[pressed=true]:bg-accent dark:data-[state=on]:bg-accent',
        // `chip` whose pressed state reads as an active filter, like Slack's Unreads: crisp surface at rest, high-contrast ink pill when pressed.
        'chip-filter':
          'bg-surface-inner text-foreground transition-colors hover:bg-accent data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90',
        // `chip` on a tinted card: the pressed state is an ink pill, so on and off never look alike.
        'chip-ink':
          'bg-foreground/6 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground data-[pressed=true]:bg-foreground data-[pressed=true]:text-background data-[state=on]:bg-foreground data-[state=on]:text-background'
      },
      size: {
        default: 'h-9 min-w-9 px-2',
        xs: 'h-6 min-w-6 px-2 text-xs',
        // A 24px toolbar chip for narrow sidebar bands; shrink-0 so a squeezed row never clips its label.
        'toolbar-compact': 'h-6 min-w-6 shrink-0 gap-1 rounded-md px-2 text-xs',
        'icon-toolbar-compact': 'size-6 shrink-0 rounded-md',
        // Fits a 28px card header.
        pill: 'h-[22px] shrink-0 gap-1 rounded-full px-2 text-2xs',
        sm: 'h-8 min-w-8 px-1.5',
        lg: 'h-10 min-w-10 px-2.5'
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

function Toggle({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
