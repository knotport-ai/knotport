import type React from 'react'
import knotTemplate from '../../../../../resources/tray/knotport-menu-barTemplate@2x.png'
import { cn } from '@/lib/class-names'

const knotMaskStyle: React.CSSProperties = {
  maskImage: `url(${knotTemplate})`,
  maskSize: 'contain',
  maskRepeat: 'no-repeat',
  maskPosition: 'center',
  WebkitMaskImage: `url(${knotTemplate})`,
  WebkitMaskSize: 'contain',
  WebkitMaskRepeat: 'no-repeat',
  WebkitMaskPosition: 'center'
}

/**
 * Knotport's pretzel-knot mark, the same template the macOS menu bar shows. It is drawn as a mask over currentColor so
 * it follows the surrounding text color in both themes.
 */
export function KnotportKnotMark({
  className,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children' | 'style'>): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-knotport-knot-mark=""
      {...props}
      className={cn('inline-block size-4 shrink-0 bg-current', className)}
      style={knotMaskStyle}
    />
  )
}
