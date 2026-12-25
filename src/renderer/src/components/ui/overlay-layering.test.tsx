// @vitest-environment happy-dom
// Open-order layering across the floating primitives (issue #392): a surface opened from inside
// another stacks above it, and a surface opened from the app keeps its own tier untouched.
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from './context-menu'
import { Dialog, DialogContent, DialogTitle } from './dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from './dropdown-menu'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './hover-card'
import { Popover, PopoverAnchor, PopoverContent, PopoverLayer } from './popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'
import { Sheet, SheetContent, SheetTitle } from './sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'
import { PickerListbox } from '@/components/native-chat/composer/pickers/NativeChatPickerParts'

afterEach(cleanup)

function slot(name: string, index = 0): HTMLElement {
  const element = document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)[index]
  if (!element) {
    throw new Error(`No open ${name} #${index}`)
  }
  return element
}

/** The inline z-index the layer rule set, or '' when the surface keeps its class tier. */
function inlineZ(element: HTMLElement): string {
  return element.style.zIndex
}

function OpenPopover({
  label,
  className,
  children
}: {
  label: string
  className?: string
  children?: React.ReactNode
}) {
  return (
    <Popover open>
      <PopoverAnchor asChild>
        <span>{label} anchor</span>
      </PopoverAnchor>
      <PopoverContent aria-label={label} className={className}>
        {children}
      </PopoverContent>
    </Popover>
  )
}

function OpenDialog({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <Dialog open>
      <DialogContent
        className={className}
        overlayClassName={className}
        aria-describedby={undefined}
      >
        <DialogTitle>Viewer</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function OpenMenu() {
  return (
    <DropdownMenu open modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button">Menu</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Item</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function OpenSelect() {
  return (
    <Select open value="a">
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="a">A</SelectItem>
      </SelectContent>
    </Select>
  )
}

function OpenTooltip() {
  return (
    <Tooltip open>
      <TooltipTrigger asChild>
        <button type="button">Tip</button>
      </TooltipTrigger>
      <TooltipContent>Tip text</TooltipContent>
    </Tooltip>
  )
}

function OpenHoverCard() {
  return (
    <HoverCard open>
      <HoverCardTrigger asChild>
        <a href="#card">Card</a>
      </HoverCardTrigger>
      <HoverCardContent>Card body</HoverCardContent>
    </HoverCard>
  )
}

function OpenSheet() {
  return (
    <Sheet open>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle>Sheet</SheetTitle>
      </SheetContent>
    </Sheet>
  )
}

function OpenContextMenu() {
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        <div data-testid="context-target">Target</div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Context item</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function openContextMenu(): void {
  fireEvent.contextMenu(document.querySelector('[data-testid="context-target"]')!)
}

describe('surfaces opened from the app keep their current z-index', () => {
  it('sets no inline z-index on any primitive, so their z classes apply as before', () => {
    render(
      <TooltipProvider>
        <OpenPopover label="Alone" />
        <OpenMenu />
        <OpenSelect />
        <OpenTooltip />
        <OpenHoverCard />
      </TooltipProvider>
    )
    expect(slot('popover-content').className).toContain('z-[60]')
    expect(slot('dropdown-menu-content').className).toContain('z-[70]')
    expect(slot('select-content').className).toContain('z-[70]')
    expect(slot('tooltip-content').className).toContain('z-[90]')
    expect(slot('hover-card-content').className).toContain('z-50')
    for (const name of [
      'popover-content',
      'dropdown-menu-content',
      'select-content',
      'tooltip-content',
      'hover-card-content'
    ]) {
      expect(inlineZ(slot(name)), name).toBe('')
    }
  })

  it('leaves dialogs, sheets and context menus on their tiers', () => {
    render(
      <>
        <OpenDialog />
        <OpenContextMenu />
      </>
    )
    openContextMenu()
    expect(slot('dialog-overlay').className).toContain('z-50')
    expect(slot('dialog-content').className).toContain('z-50')
    expect(inlineZ(slot('dialog-overlay'))).toBe('')
    expect(inlineZ(slot('dialog-content'))).toBe('')
    expect(slot('context-menu-content').className).toContain('z-[70]')
    expect(inlineZ(slot('context-menu-content'))).toBe('')
    cleanup()
    render(<OpenSheet />)
    expect(slot('sheet-content').className).toContain('z-50')
    expect(inlineZ(slot('sheet-overlay'))).toBe('')
    expect(inlineZ(slot('sheet-content'))).toBe('')
  })

  it('keeps a caller z class as the surface tier', () => {
    render(<OpenPopover label="Raised" className="z-[110]" />)
    expect(inlineZ(slot('popover-content'))).toBe('')
  })
})

describe('surfaces opened from inside a popover stack above it', () => {
  it('lifts a dialog above the popover it opened from, overlay included', () => {
    render(
      <OpenPopover label="Item">
        <OpenDialog />
      </OpenPopover>
    )
    expect(inlineZ(slot('popover-content'))).toBe('')
    expect(inlineZ(slot('dialog-overlay'))).toBe('61')
    expect(inlineZ(slot('dialog-content'))).toBe('61')
    expect(slot('dialog-overlay').dataset.overlayLayer).toBe('61')
  })

  it('stacks the Activity, item popover, viewer, menu and tooltip chain in open order', () => {
    render(
      <TooltipProvider>
        <OpenPopover label="Activity">
          <OpenPopover label="Item">
            <OpenDialog>
              <OpenMenu />
              <OpenSelect />
              <OpenTooltip />
            </OpenDialog>
          </OpenPopover>
        </OpenPopover>
      </TooltipProvider>
    )
    expect(inlineZ(slot('popover-content', 0))).toBe('')
    expect(inlineZ(slot('popover-content', 1))).toBe('61')
    expect(inlineZ(slot('dialog-content'))).toBe('62')
    expect(inlineZ(slot('dialog-overlay'))).toBe('62')
    // Menus (70) and tooltips (90) already sit above 62.
    expect(inlineZ(slot('dropdown-menu-content'))).toBe('')
    expect(inlineZ(slot('select-content'))).toBe('')
    expect(inlineZ(slot('tooltip-content'))).toBe('')
  })

  it('lifts sheets, hover cards and context menus opened from a popover or dialog', () => {
    render(
      <OpenPopover label="Item">
        <OpenHoverCard />
        <OpenSheet />
      </OpenPopover>
    )
    expect(inlineZ(slot('hover-card-content'))).toBe('61')
    expect(inlineZ(slot('sheet-overlay'))).toBe('61')
    expect(inlineZ(slot('sheet-content'))).toBe('61')
    cleanup()
    render(
      <OpenDialog className="z-[80]">
        <OpenContextMenu />
      </OpenDialog>
    )
    openContextMenu()
    // A dialog that sits above menus by its own class still gets its menus above it.
    expect(inlineZ(slot('context-menu-content'))).toBe('81')
  })

  it('lifts menus, selects and tooltips inside a surface on a higher tier', () => {
    render(
      <TooltipProvider>
        <OpenDialog className="z-[110]">
          <OpenMenu />
          <OpenSelect />
          <OpenTooltip />
        </OpenDialog>
      </TooltipProvider>
    )
    expect(inlineZ(slot('dropdown-menu-content'))).toBe('111')
    expect(inlineZ(slot('select-content'))).toBe('111')
    expect(inlineZ(slot('tooltip-content'))).toBe('111')
  })

  it('stacks a dialog hoisted beside popover content above the popover with PopoverLayer', () => {
    render(
      <Popover open>
        <PopoverAnchor asChild>
          <span>anchor</span>
        </PopoverAnchor>
        <PopoverContent aria-label="Usage">Rows</PopoverContent>
        <PopoverLayer>
          <OpenDialog />
        </PopoverLayer>
      </Popover>
    )
    expect(inlineZ(slot('dialog-content'))).toBe('61')
  })

  it('lifts the composer pickers inside a popover above it, and not elsewhere', async () => {
    const { findByRole } = render(
      <div className="native-chat-appearance">
        <PickerListbox id="outside">
          <div role="option" aria-selected={false}>
            Outside
          </div>
        </PickerListbox>
      </div>
    )
    const outside = (await findByRole('listbox')).parentElement!
    expect(outside.className).toContain('z-50')
    expect(outside.style.zIndex).toBe('')
    cleanup()
    const inside = render(
      <OpenPopover label="Launch setup">
        <PickerListbox id="inside">
          <div role="option" aria-selected={false}>
            Inside
          </div>
        </PickerListbox>
      </OpenPopover>
    )
    expect((await inside.findByRole('listbox')).parentElement!.style.zIndex).toBe('61')
  })
})
