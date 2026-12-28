// Every shared scroller, each filling up past its height while it is on screen.
// tests/component-fixtures/click-stability.spec.ts requires that its rows keep their column.
import { useEffect, useRef, useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { SettingsGroup, SettingsGroupScrollRows } from '../settings/section-layout/SettingsGroup'
import { SettingsSearchResultsList } from '../settings/navigation/SettingsSidebarSearch'
import { Bell } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from './context-menu'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog'
import { DialogDisclosure } from './dialog-parts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from './dropdown-menu'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './hover-card'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

const FEW = 2
const MANY = 120

/** Row numbers, few until the page is told to fill them. */
function useRows(): number[] {
  const [count, setCount] = useState(FEW)
  useEffect(() => {
    const fill = (): void => setCount(MANY)
    window.addEventListener('fixture-fill-rows', fill)
    return () => window.removeEventListener('fixture-fill-rows', fill)
  }, [])
  return Array.from({ length: count }, (_, index) => index + 1)
}

function Rows(): React.JSX.Element {
  return (
    <div data-lane-rows="">
      {useRows().map((row) => (
        <p key={row} data-lane-row={row}>
          Row {row}
        </p>
      ))}
    </div>
  )
}

export const dialog = defineFixture({
  render: () => (
    <Dialog open>
      <DialogContent scrollable>
        <DialogHeader>
          <DialogTitle>Changed files</DialogTitle>
          <DialogDescription>The list fills while the dialog is open.</DialogDescription>
        </DialogHeader>
        <Rows />
      </DialogContent>
    </Dialog>
  )
})

export const disclosure = defineFixture({
  width: 420,
  render: () => (
    <div className="space-y-4">
      <DialogDisclosure label="Details" variant="code" defaultOpen>
        <Rows />
      </DialogDisclosure>
    </div>
  )
})

export const statusDisclosure = defineFixture({
  width: 420,
  render: () => (
    <DialogDisclosure label="3 files changed" variant="code" status="muted" defaultOpen>
      <Rows />
    </DialogDisclosure>
  )
})

export const popover = defineFixture({
  render: () => (
    <Popover open>
      <PopoverTrigger>Requests</PopoverTrigger>
      <PopoverContent tone="requests" className="max-h-60 w-72">
        <Rows />
      </PopoverContent>
    </Popover>
  )
})

function MenuRows(): React.JSX.Element[] {
  return useRows().map((row) => (
    <DropdownMenuItem key={row} data-lane-row={row}>
      Row {row}
    </DropdownMenuItem>
  ))
}

export const menu = defineFixture({
  render: () => (
    <DropdownMenu open>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <MenuRows />
      </DropdownMenuContent>
    </DropdownMenu>
  )
})

export const submenu = defineFixture({
  render: () => (
    <DropdownMenu open>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          <DropdownMenuSubContent scrollable className="w-56">
            <MenuRows />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
})

function ContextMenuRows(): React.JSX.Element[] {
  return useRows().map((row) => (
    <ContextMenuItem key={row} data-lane-row={row}>
      Row {row}
    </ContextMenuItem>
  ))
}

/** A context menu has no open prop, so the page right-clicks its own trigger. */
function OpenContextMenu(): React.JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    triggerRef.current?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })
    )
  }, [])
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button ref={triggerRef} type="button">
          Workspace
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuRows />
      </ContextMenuContent>
    </ContextMenu>
  )
}

export const contextMenu = defineFixture({ render: () => <OpenContextMenu /> })

function OpenHoverCard({
  variant
}: {
  variant: 'workspace-details' | 'peek' | 'row-details'
}): React.JSX.Element {
  return (
    <HoverCard open>
      <HoverCardTrigger>Details</HoverCardTrigger>
      <HoverCardContent side="bottom" align="start" variant={variant}>
        {/* A peek is as wide as its content, so longer row numbers must not widen it. */}
        <div className={variant === 'peek' ? 'w-60' : undefined}>
          <Rows />
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

export const workspaceDetails = defineFixture({
  render: () => <OpenHoverCard variant="workspace-details" />
})

export const peek = defineFixture({ render: () => <OpenHoverCard variant="peek" /> })

export const rowDetails = defineFixture({ render: () => <OpenHoverCard variant="row-details" /> })

function SelectRows(): React.JSX.Element[] {
  return useRows().map((row) => (
    <SelectItem key={row} value={String(row)} data-lane-row={row}>
      Row {row}
    </SelectItem>
  ))
}

export const select = defineFixture({
  render: () => (
    <Select open value="1">
      <SelectTrigger className="w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectRows />
      </SelectContent>
    </Select>
  )
})

export const selectBelow = defineFixture({
  render: () => (
    <Select open value="1">
      <SelectTrigger className="w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-64">
        <SelectRows />
      </SelectContent>
    </Select>
  )
})

function ScrollRows(): React.JSX.Element {
  const rows = useRows()
  return (
    <SettingsGroup title="Agents">
      <SettingsGroupScrollRows rowCount={rows.length} label="Agents">
        {rows.map((row) => (
          <div key={row} data-settings-row="" data-lane-row={row} className="py-3">
            Row {row}
          </div>
        ))}
      </SettingsGroupScrollRows>
    </SettingsGroup>
  )
}

export const settingsRows = defineFixture({
  width: 560,
  render: () => (
    <div className="settings-view-shell bg-background text-foreground">
      <div className="p-6">
        <ScrollRows />
      </div>
    </div>
  )
})

function SearchResults(): React.JSX.Element {
  return (
    <div className="flex h-80 w-72 flex-col bg-worktree-sidebar">
      <SettingsSearchResultsList
        results={useRows().map((row) => ({
          key: `row-${row}`,
          section: {
            id: `row-${row}`,
            title: 'Notifications',
            description: '',
            icon: Bell,
            group: 'general',
            searchEntries: []
          },
          entry: { title: `Row ${row}`, keywords: [] },
          isPane: false,
          targetId: `row-${row}`
        }))}
        selectedIndex={0}
        query="row"
        listboxId="results"
        getOptionId={(index) => `lane-option-${index + 1}`}
        groupTitleById={new Map()}
        hiddenResultCount={0}
        pending={false}
        onSelect={() => {}}
      />
    </div>
  )
}

export const searchResults = defineFixture({ render: () => <SearchResults /> })
