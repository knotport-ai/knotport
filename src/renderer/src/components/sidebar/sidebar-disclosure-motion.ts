import { animateListFold } from '@/components/ui/list-fold-transition'

const ROW_KEY = 'data-bot-fold-key'

export function animateBotDisclosure(
  control: HTMLElement | null,
  toggle: () => void,
  restore?: () => void
): void {
  animateListFold(
    control,
    toggle,
    restore ? '[data-sidebar-motion="sidebar-chat"]' : '[data-sidebar-motion="sidebar-rows"]',
    ROW_KEY,
    restore
      ? {
          restore,
          itemSelector: `[data-bot-sidebar-chat][${ROW_KEY}]`
        }
      : undefined
  )
}
