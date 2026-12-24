// The surface of the People and Group `@` lists, drawn in the composer's popover slot. It matches the
// `/` palette: the same width, glass, row density, soft highlight and bottom fade.
import { forwardRef, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { PICKER_PALETTE_WIDTH } from '../../native-chat/composer/pickers/NativeChatPickerParts'

type ListProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'className'> & {
  'data-testid'?: string
}

export const ComposerInlinePalette = forwardRef<
  HTMLDivElement,
  ListProps & {
    /** Status lines or notices under the list, outside its scroll. */
    after?: React.ReactNode
    /** Tallest the list grows, in px. */
    maxHeight?: number
    children: React.ReactNode
  }
>(function ComposerInlinePalette({ after, maxHeight = 224, children, ...listProps }, ref) {
  const list = useRef<HTMLDivElement | null>(null)
  const [faded, setFaded] = useState(false)
  const updateFade = useCallback(() => {
    const element = list.current
    setFaded(
      Boolean(element && element.scrollHeight - element.scrollTop - element.clientHeight > 1)
    )
  }, [])
  useLayoutEffect(updateFade)
  return (
    <div
      data-picker-palette=""
      data-kubai-still=""
      style={{ maxWidth: PICKER_PALETTE_WIDTH }}
      className="knotport-popover-glass mb-1.5 flex w-full flex-col overflow-hidden rounded-[14px] text-popover-foreground has-[>:only-child:empty]:hidden"
    >
      <div
        {...listProps}
        ref={(element) => {
          list.current = element
          if (typeof ref === 'function') {
            ref(element)
          } else if (ref) {
            ref.current = element
          }
        }}
        style={{ maxHeight }}
        onScroll={updateFade}
        className={cn(
          'scrollbar-sleek min-h-0 overflow-y-auto scroll-pb-7 px-1.5 pt-1.5 pb-1 empty:hidden',
          faded && 'knotport-picker-fade'
        )}
      >
        {children}
      </div>
      {after}
    </div>
  )
})
