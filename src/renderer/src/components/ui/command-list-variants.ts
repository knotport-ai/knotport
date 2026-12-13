import { cva } from 'class-variance-authority'
import { menuSeparatorVariants } from './menu-item'

export const commandGroupVariants = cva(
  'overflow-hidden text-foreground [&_[cmdk-group-heading]]:text-muted-foreground',
  {
    variants: {
      variant: {
        default:
          'p-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold',
        menu: 'p-0 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-[5px] [&_[cmdk-group-heading]]:pb-[3px] [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold'
      }
    },
    defaultVariants: { variant: 'default' }
  }
)

export const COMMAND_ITEM_BASE_CLASS =
  'relative flex cursor-default gap-2 select-none items-center rounded-md px-2 py-1.5 text-xs outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*="size-"])]:size-3.5'

export const commandItemVariants = cva('', {
  variants: {
    selection: {
      default: '',
      palette: 'jump-palette-item',
      menu: 'data-[selected=true]:bg-black/8 data-[selected=true]:text-popover-foreground dark:data-[selected=true]:bg-white/14'
    },
    density: {
      default: '',
      workspace: 'px-3 py-2 text-xs',
      flush: 'p-0',
      menu: 'rounded-md px-2.5 py-[5px] text-xs leading-4',
      // Title + subtitle rows in a field-anchored picker: 40px with the check column 6px in from a p-1 list.
      picker: 'min-h-10 gap-2 rounded-md py-1 pr-1 pl-1.5'
    },
    // Cmd+J's workspace row box: titles share one column across row kinds.
    shape: {
      default: '',
      'palette-row':
        'group flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors data-[selected=true]:text-foreground',
      // A palette section's "N more · See more" line.
      'palette-hint': 'group min-h-7 gap-1.5 rounded-md py-1 text-[11.5px] text-muted-foreground'
    },
    emphasis: { default: '', pinned: 'bg-muted/35' }
  },
  defaultVariants: { selection: 'default' }
})

export const commandSeparatorVariants = cva('', {
  variants: {
    variant: { default: '-mx-1 h-px bg-border', menu: menuSeparatorVariants() }
  },
  defaultVariants: { variant: 'default' }
})

export const commandInputVariants = cva('flex items-center bg-muted/30 px-3 py-1', {
  variants: {
    variant: {
      default: 'border-b border-border',
      framed: 'rounded-md border border-input',
      menu: 'h-8 border-b border-menu-separator bg-transparent px-2.5 py-0',
      pill: [
        'group/pill h-[30px] gap-1.5 rounded-[8px] border-0 px-2.5 py-0',
        'bg-black/[0.045] shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.03)] ring-1 ring-black/[0.065] ring-inset',
        'dark:bg-white/[0.065] dark:shadow-[inset_0_1px_1.5px_rgba(0,0,0,0.22)] dark:ring-white/[0.085]',
        'transition-[background-color,box-shadow] duration-150 ease-out',
        'focus-within:bg-background/95 focus-within:shadow-[0_0_0_3px_rgba(0,122,255,0.16)] focus-within:ring-[1.5px] focus-within:ring-[#007aff]/55',
        'dark:focus-within:bg-white/[0.09] dark:focus-within:shadow-[0_0_0_3px_rgba(10,132,255,0.22)] dark:focus-within:ring-[#0a84ff]/65'
      ].join(' '),
      // 36px search over `picker` rows; px-2.5 puts the icon on the rows' check column.
      picker: 'h-9 border-b border-border px-2.5 py-0',
      // 36px search row over a hairline, in the macOS/Linear palette style.
      palette: 'h-9 border-b border-border/60 bg-transparent px-3 py-0'
    }
  },
  defaultVariants: { variant: 'default' }
})
