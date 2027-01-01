'use client'

import * as React from 'react'
import type { VariantProps } from 'class-variance-authority'
import * as ToggleGroupPrimitive from 'radix-ui/toggle-group'

import { cn } from '@/lib/class-names'
import { toggleVariants } from '@/components/ui/toggle'

type ToggleGroupVariantProps = Omit<VariantProps<typeof toggleVariants>, 'variant'> & {
  variant?:
    | VariantProps<typeof toggleVariants>['variant']
    | 'segmented-card'
    | 'segmented-pill'
    | 'underline'
}

const ToggleGroupContext = React.createContext<
  ToggleGroupVariantProps & {
    spacing?: number
    density?: 'default' | 'compact'
    /** `soft` lifts a pill's chosen segment by tone and shadow alone, with no ring round it. */
    thumb?: 'outlined' | 'soft'
  }
>({
  size: 'default',
  variant: 'default',
  spacing: 0
})

type ToggleGroupVariant = ToggleGroupVariantProps['variant']

/** Variants that draw their own segments: corners, padding and shadow hold at any spacing and size. */
function drawsOwnSegments(
  variant: ToggleGroupVariant
): variant is 'segmented-card' | 'segmented-pill' | 'underline' {
  return variant === 'segmented-card' || variant === 'segmented-pill' || variant === 'underline'
}

/** Buttons that touch at spacing 0 read as one bar: round only at its two ends, with no shadow between. */
function joinsAtZeroSpacing(variant: ToggleGroupVariant): boolean {
  return !variant || variant === 'default' || variant === 'outline'
}

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 0,
  density = 'default',
  thumb = 'outlined',
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  ToggleGroupVariantProps & {
    spacing?: number
    density?: 'default' | 'compact'
    thumb?: 'outlined' | 'soft'
  }) {
  const contextValue = React.useMemo(
    () => ({ variant, size, spacing, density, thumb }),
    [variant, size, spacing, density, thumb]
  )

  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      style={{ '--gap': spacing } as React.CSSProperties}
      className={cn(
        'group/toggle-group flex w-fit items-center gap-[--spacing(var(--gap))] rounded-md data-[spacing=default]:data-[variant=outline]:shadow-xs',
        variant === 'segmented-card' && 'grid w-full grid-cols-2 rounded-md bg-muted p-0.5',
        variant === 'segmented-pill' && 'shrink-0 bg-foreground/7 p-0.5',
        // A rail page's view row: flush tabs sharing the toolbar's bottom hairline.
        variant === 'underline' && 'h-full shrink-0 items-stretch gap-4.5 rounded-none',
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={contextValue}>{children}</ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> & ToggleGroupVariantProps) {
  const context = React.useContext(ToggleGroupContext)
  const selectedVariant = context.variant || variant

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={selectedVariant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        toggleVariants({
          variant: drawsOwnSegments(selectedVariant) ? 'default' : selectedVariant,
          size: context.size || size
        }),
        'w-auto min-w-0 shrink-0 px-3 focus:z-10 focus-visible:z-10',
        // A data-attribute class outranks a plain one, so these may not reach a variant with its own segments.
        !drawsOwnSegments(selectedVariant) &&
          (context.density === 'compact' ? 'data-[size=xs]:px-1' : 'data-[size=xs]:px-2'),
        joinsAtZeroSpacing(selectedVariant) &&
          'data-[spacing=0]:rounded-none data-[spacing=0]:shadow-none data-[spacing=0]:first:rounded-l-md data-[spacing=0]:last:rounded-r-md data-[spacing=0]:data-[variant=outline]:border-l-0 data-[spacing=0]:data-[variant=outline]:first:border-l',
        // Why foreground-derived cues: themes often paint --card and --muted the same, hiding a card-only thumb.
        selectedVariant === 'segmented-card' &&
          'h-7 rounded-sm border-0 bg-transparent text-muted-foreground shadow-none hover:bg-card/70 hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-card-foreground data-[state=on]:shadow-xs data-[state=on]:inset-ring-1 data-[state=on]:inset-ring-foreground/12',
        // Compact pill for a block header: 20px segments, the same foreground-derived thumb.
        selectedVariant === 'segmented-pill' &&
          context.thumb !== 'soft' &&
          'h-5 rounded-sm border-0 bg-transparent px-2 text-xs font-normal text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-card-foreground data-[state=on]:inset-ring-1 data-[state=on]:inset-ring-foreground/12',
        selectedVariant === 'segmented-pill' &&
          context.thumb === 'soft' &&
          'h-5 gap-1.5 rounded-sm border-0 bg-transparent px-2 text-xs font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-xs dark:data-[state=on]:bg-foreground/15',
        selectedVariant === 'underline' && RAIL_UNDERLINE_ITEM_CLASS,
        selectedVariant === 'underline' &&
          context.density === 'compact' &&
          COMPACT_UNDERLINE_ITEM_CLASS,
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

/**
 * One underline view item: full band height, 2px bar on the band's bottom hairline when on. Exported so a page's
 * navigation row (buttons with aria-current) looks identical to a view row.
 */
const RAIL_UNDERLINE_ITEM_CLASS =
  "relative h-full gap-1.5 rounded-none border-0 bg-transparent px-0 text-settings-detail font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground focus-visible:ring-inset data-[state=on]:bg-transparent data-[state=on]:text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-transparent after:content-[''] data-[state=on]:after:bg-foreground aria-[current=page]:text-foreground aria-[current=page]:after:bg-foreground"

// In a side panel. An item is as narrow as its label, so the focus ring goes round the words, not across them.
const COMPACT_UNDERLINE_ITEM_CLASS =
  'text-sm focus-visible:ring-0 *:data-[slot=weight-stable-label]:-mx-1 *:data-[slot=weight-stable-label]:rounded-sm *:data-[slot=weight-stable-label]:px-1 *:data-[slot=weight-stable-label]:py-0.5 focus-visible:*:data-[slot=weight-stable-label]:ring-[3px] focus-visible:*:data-[slot=weight-stable-label]:ring-ring/50'

/** The quiet number after an underline item's label; two digits' room, so 9 to 10 moves nothing. */
const UNDERLINE_ITEM_COUNT_CLASS =
  'min-w-[2ch] text-start text-2xs font-normal tabular-nums text-muted-foreground'

export { ToggleGroup, ToggleGroupItem, RAIL_UNDERLINE_ITEM_CLASS, UNDERLINE_ITEM_COUNT_CLASS }
