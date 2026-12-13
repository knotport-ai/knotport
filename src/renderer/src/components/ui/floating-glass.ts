/**
 * The frosted surface every floating element shares; tokens live in main.css (--floating-glass-*).
 * Menus and popovers get the same look from .knotport-popover-glass.
 */
export const FLOATING_GLASS_SURFACE =
  'border-[0.75px] border-(--floating-glass-border) bg-(--floating-glass-surface) shadow-(--floating-glass-shadow) [-webkit-backdrop-filter:var(--floating-glass-filter)] [backdrop-filter:var(--floating-glass-filter)]'

/** A padded notice card: its copy stays clear of the close button inside the top-right corner. */
export const FLOATING_GLASS_CARD = `${FLOATING_GLASS_SURFACE} has-[>[data-notice-close]]:pe-8`
