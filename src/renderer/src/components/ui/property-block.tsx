import type * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/class-names'

const propertyBlockVariants = cva('grid min-w-0 grid-cols-1 gap-x-6 text-start text-xs', {
  variants: {
    // The most columns the block uses when it has room; its own container steps it down.
    columns: {
      1: '',
      2: '@min-[17rem]/props:grid-cols-2',
      3: '@min-[17rem]/props:grid-cols-2 @min-[34rem]/props:grid-cols-3',
      4: '@min-[17rem]/props:grid-cols-2 @min-[34rem]/props:grid-cols-3 @min-[44rem]/props:grid-cols-4'
    },
    density: {
      default: 'gap-y-3.5',
      // Inside a list row, where the row's own padding already separates it from its neighbours.
      compact: 'gap-y-1.5'
    }
  },
  defaultVariants: { columns: 2, density: 'default' }
})

const propertyValueVariants = cva('min-w-0 [overflow-wrap:anywhere]', {
  variants: {
    size: {
      default: '',
      sm: 'text-sm',
      xs: 'text-2xs'
    },
    tone: {
      default: 'text-foreground',
      muted: 'text-muted-foreground'
    },
    mono: { true: 'font-mono tabular-nums' }
  },
  defaultVariants: { size: 'default', tone: 'default' }
})

/**
 * Short facts of one kind as a block: each label sits above its value, columns line up, and
 * the block has no box or fill of its own, so it reads on whatever surface holds it. Its own
 * container steps it down from `columns` to two and then one as the space narrows, so a fact
 * wraps rather than truncating beside a fixed label column.
 */
function PropertyBlock({
  columns,
  density,
  className,
  ...props
}: React.ComponentProps<'dl'> & VariantProps<typeof propertyBlockVariants>) {
  return (
    <div data-slot="property-block-frame" className="@container/props min-w-0">
      <dl
        data-slot="property-block"
        className={cn(propertyBlockVariants({ columns, density }), className)}
        {...props}
      />
    </div>
  )
}

/** One fact of a PropertyBlock. `wide` gives long text, lists and tiles the whole row. */
function PropertyBlockItem({
  label,
  wide = false,
  size,
  tone,
  mono,
  className,
  valueClassName,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'title'> &
  VariantProps<typeof propertyValueVariants> & {
    label: React.ReactNode
    wide?: boolean
    /** Layout for the value, e.g. a fixed row height that centres a menu trigger. */
    valueClassName?: string
  }) {
  return (
    <div
      data-slot="property-block-item"
      className={cn('min-w-0', wide && 'col-span-full', className)}
      {...props}
    >
      <dt className="mb-1 truncate text-2xs font-semibold text-muted-foreground">{label}</dt>
      <dd className={cn(propertyValueVariants({ size, tone, mono }), valueClassName)}>
        {children}
      </dd>
    </div>
  )
}

export { PropertyBlock, PropertyBlockItem }
