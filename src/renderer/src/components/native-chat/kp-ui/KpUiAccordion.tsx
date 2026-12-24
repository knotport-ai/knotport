import { useId, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiFlag, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'

export function KpUiAccordion({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div data-kp-ui="Accordion" className="flex min-w-0 flex-col gap-1.5">
      {children}
    </div>
  )
}

export function KpUiSection({
  node,
  children
}: {
  node: KpUiElementNode
  children: ReactNode
}): React.JSX.Element {
  const { scope, words, set, path } = useKpUiBlockScope()
  const id = useId()
  // Kept with the message under the section's own id, so scrolling away does not fold it again.
  const cell = `${node.id}${path}`
  const opened = scope.get(cell)
  const open = typeof opened === 'boolean' ? opened : readKpUiFlag(node, 'open', scope)
  return (
    <div data-kp-ui="Section" className="min-w-0 rounded-xl bg-foreground/4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => set({ [cell]: !open })}
        className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left font-medium text-chat-foreground-strong transition-colors hover:bg-foreground/4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-chat-foreground-faint transition-transform motion-reduce:transition-none',
            open && 'rotate-90'
          )}
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {readKpUiText(node, 'title', scope, words)}
        </span>
      </button>
      <Collapse open={open} keepMounted id={id}>
        <div className="flex min-w-0 flex-col gap-2.5 px-3.5 pt-0.5 pb-3.5">{children}</div>
      </Collapse>
    </div>
  )
}
