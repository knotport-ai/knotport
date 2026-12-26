import { cva } from 'class-variance-authority'

/** Balanced frosted glass surface shared by dropdown, context, and popover menus. */
export const MENU_SURFACE_CLASS =
  'knotport-popover-glass rounded-[12px] p-[6px] text-popover-foreground'

export const dropdownMenuContentVariants = cva('', {
  variants: {
    density: {
      default: 'min-w-[11rem]',
      compact: 'min-w-[11rem]',
      comfortable: 'min-w-[11rem] p-2',
      sidebar: 'w-auto min-w-[144px] max-w-[200px] rounded-lg p-1'
    },
    variant: { default: '', picker: 'p-0', borderless: 'border-0' }
  },
  defaultVariants: { density: 'default', variant: 'default' }
})
