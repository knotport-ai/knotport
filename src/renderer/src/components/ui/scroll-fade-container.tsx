import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import { useScrollFade, type ScrollFadeOptions } from './use-scroll-fade'

/**
 * A row that scrolls sideways and fades at each edge with more past it. The caller lays the row out and
 * makes it scroll.
 */
export function ScrollFadeContainer({
  ref,
  fadeWidth,
  keepClear,
  onScroll,
  ...props
}: React.ComponentProps<'div'> & {
  fadeWidth?: ScrollFadeOptions['width']
  keepClear?: ScrollFadeOptions['keepClear']
}): React.JSX.Element {
  const fade = useScrollFade<HTMLDivElement>({ width: fadeWidth, keepClear })
  return (
    <div
      {...props}
      ref={useComposedRefs(ref, fade.ref)}
      onScroll={(event) => {
        onScroll?.(event)
        fade.onScroll()
      }}
    />
  )
}
