import {
  LIST_TABLE_ROW_SURFACE_CLASS,
  LIST_TABLE_STICKY_CELL_BASE_CLASS
} from '@/lib/list-interaction/list-table-layout'

// Fixed non-Name track widths keep column axes aligned pixel-for-pixel across header and rows.
// Name (+ schedule) | Project | [Host] | Next run | Last run | Actions
const AUTOMATIONS_TABLE_GRID_CLASS =
  'grid grid-cols-[minmax(14rem,1fr)_10.5rem_8rem_11.5rem_1.75rem]'
const AUTOMATIONS_TABLE_GRID_WITH_HOST_CLASS =
  'grid grid-cols-[minmax(14rem,1fr)_10.5rem_7.5rem_8rem_11.5rem_1.75rem]'

// Aligns the Name column header with row titles past the leading 16px (`size-4`) icon + 10px (`gap-2.5`) gap.
export const AUTOMATIONS_NAME_ICON_OFFSET_CLASS = 'pl-[26px]'

const AUTOMATIONS_TABLE_FILL_CLASS =
  'before:bg-(--automation-row-fill) not-focus-visible:not-data-[current=true]:hover:[--automation-row-fill:var(--list-row-hover)] not-focus-visible:data-[current=true]:[--automation-row-fill:var(--list-row-selected)]'
const AUTOMATIONS_TABLE_FOCUS_CLASS =
  'focus-visible:outline-none focus-visible:[--automation-row-fill:color-mix(in_srgb,var(--foreground)_46%,var(--background))] dark:focus-visible:[--automation-row-fill:color-mix(in_srgb,var(--foreground)_42%,var(--background))] focus-visible:[&_.text-muted-foreground]:text-foreground'

export const AUTOMATIONS_TABLE_ROW_CLASS = `group/list-table-row w-full scroll-mt-8 cursor-pointer items-center gap-3 ps-[var(--list-table-gutter,1rem)] pe-[var(--list-table-gutter-end,var(--list-table-gutter,1rem))] py-2 text-left text-settings-detail transition-colors ${LIST_TABLE_ROW_SURFACE_CLASS} ${AUTOMATIONS_TABLE_FILL_CLASS} ${AUTOMATIONS_TABLE_FOCUS_CLASS}`

export const AUTOMATIONS_TABLE_STICKY_CELL_CLASS = `${LIST_TABLE_STICKY_CELL_BASE_CLASS} z-20 transition-colors in-data-scrolled-x:bg-[var(--automation-row-fill,var(--background))]`

/** The Host column appears only when the list spans more than one host. */
export function automationsTableGridClass(showHost: boolean): string {
  return showHost ? AUTOMATIONS_TABLE_GRID_WITH_HOST_CLASS : AUTOMATIONS_TABLE_GRID_CLASS
}
