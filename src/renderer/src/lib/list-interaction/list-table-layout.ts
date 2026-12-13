// Share list-table chrome to prevent drift; lists supply only column templates.
// `--list-table-gutter` (default 12px) is the row's side padding and the sticky cells' offset; a rail page sets it
// to its page gutter so rows, headers and hairlines share the page's edges without padding the scroller.
const LIST_TABLE_HEADER_WASH = 'bg-[color-mix(in_srgb,var(--muted)_40%,var(--background))]'
const LIST_TABLE_HEADER_BASE_CLASS =
  'sticky top-0 z-30 h-8 items-center gap-3 border-b ps-[var(--list-table-gutter,0.75rem)] pe-[var(--list-table-gutter-end,var(--list-table-gutter,0.75rem))] text-settings-caption font-medium text-muted-foreground'

// Why: z-30 and opaque wash ensure scrolled rows cannot show through the sticky header.
export const LIST_TABLE_HEADER_CLASS = `${LIST_TABLE_HEADER_BASE_CLASS} border-border/50 ${LIST_TABLE_HEADER_WASH}`

// Flush header on the page background: its hairline shows only while rows scroll beneath it (`data-scrolled-under`,
// see useScrolledUnder). The border stays 1px transparent at rest so toggling it never shifts the rows.
export const LIST_TABLE_SCROLL_EDGE_HEADER_CLASS = `${LIST_TABLE_HEADER_BASE_CLASS} border-transparent bg-background data-[scrolled-under]:border-border/50`
// The zero-height sentinel useScrolledUnder watches, as the scroller's first child. Sticky left so scrolling a wide
// table sideways never carries it out of view and fakes a scrolled-under state.
export const LIST_TABLE_SCROLL_EDGE_SENTINEL_CLASS =
  'pointer-events-none invisible sticky left-0 h-0 w-full shrink-0'

// The app's list-row highlight, as in the sidebar: a rounded fill inset from the row's edges behind the whole row,
// subtle on hover and firmer when selected. The row positions the fill; its cells stay clear above it.
export const LIST_TABLE_ROW_SURFACE_CLASS =
  'relative isolate before:pointer-events-none before:absolute before:inset-y-px before:inset-x-[calc(var(--list-table-gutter,0.75rem)/2)] before:-z-10 before:rounded-md before:transition-colors'
export const LIST_TABLE_ROW_HIGHLIGHT_CLASS = `${LIST_TABLE_ROW_SURFACE_CLASS} hover:before:bg-list-row-hover`

// Row text on the S1 compact scale: 12.5px medium titles over 11.5px muted detail.
export const LIST_TABLE_ROW_TITLE_CLASS = 'text-settings-body font-medium text-foreground'
export const LIST_TABLE_ROW_DETAIL_CLASS = 'text-settings-detail text-muted-foreground'

// Why: keep keyboard-selected rows clear of the sticky table header.
export const LIST_TABLE_ROW_CLASS = `group/list-table-row w-full min-h-11 scroll-mt-8 cursor-pointer items-center gap-3 ps-[var(--list-table-gutter,0.75rem)] pe-[var(--list-table-gutter-end,var(--list-table-gutter,0.75rem))] py-3 text-left text-settings-body transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${LIST_TABLE_ROW_HIGHLIGHT_CLASS}`

// Why: a table whose tracks outgrow a narrow pane must widen its rows/header too, or hover, dividers and header tint stop short when scrolled sideways.
export const LIST_TABLE_SPAN_TRACKS_CLASS = 'w-fit min-w-full'

// Holds through hover, so a selected row never flickers back to the hover tint.
export const LIST_TABLE_ROW_SELECTED_CLASS =
  'before:bg-list-row-selected hover:before:bg-list-row-selected'

// Flatten tint for opaque sticky cells; pseudo-element strips cover gutters/gaps so scrolled columns cannot show through.
export const LIST_TABLE_STICKY_CELL_BASE_CLASS =
  'sticky left-[var(--list-table-gutter,0.75rem)] flex min-w-0 self-stretch items-center before:absolute before:left-[calc(var(--list-table-gutter,0.75rem)*-1)] before:top-0 before:bottom-0 before:w-[var(--list-table-gutter,0.75rem)] before:bg-inherit after:absolute after:-right-3 after:top-0 after:bottom-0 after:w-3 after:bg-inherit'

export const LIST_TABLE_SCROLL_EDGE_STICKY_HEADER_CELL_CLASS = `${LIST_TABLE_STICKY_CELL_BASE_CLASS} z-10 bg-background`

// Why: a frozen cell stays clear so the row's inset highlight shows through it; only while the table is scrolled
// sideways (RailPageScroll's data-scrolled-x) does it paint an opaque surface in the row's highlight colors.
export const LIST_TABLE_STICKY_ROW_CELL_CLASS = `${LIST_TABLE_STICKY_CELL_BASE_CLASS} z-20 transition-colors in-data-scrolled-x:bg-background in-data-scrolled-x:group-hover/list-table-row:bg-list-row-hover in-data-scrolled-x:group-data-[current=true]/list-table-row:bg-list-row-selected`

// Absolute virtual rows need individual bottom separators; compositing over each row preserves its selection wash beneath the hairline.
export const LIST_TABLE_ROW_DIVIDER_CLASS = 'border-b border-border/50'
