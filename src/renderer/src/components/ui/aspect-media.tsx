import * as React from 'react'
import { cn } from '@/lib/class-names'
import { knownNaturalSize, rememberNaturalSize } from './natural-image-size'

type AspectMediaProps = Omit<
  React.ComponentProps<'img'>,
  'src' | 'alt' | 'width' | 'height' | 'style'
> & {
  src: string
  alt: string
  /** The picture's own size when the caller knows it; the frame never grows past `width`. */
  width?: number
  height?: number
  /** Width over height, for a picture that fills its column whatever its own shape. */
  ratio?: number
  fit?: 'contain' | 'cover'
  maxHeight?: number
  /** Kept free for a picture whose size nothing knows yet. */
  pendingHeight?: number
  /** Styles the frame; the picture fills it. */
  className?: string
}

/**
 * A picture in a frame that has its final size before the picture arrives. A picture of unknown size
 * takes `pendingHeight` and grows once; its size is then remembered by URL, so it never grows again.
 */
export function AspectMedia(props: AspectMediaProps): React.JSX.Element {
  // Another picture starts over: neither the size nor the fade of the previous one applies to it.
  return <AspectMediaFrame key={props.src} {...props} />
}

function AspectMediaFrame({
  src,
  alt,
  width,
  height,
  ratio,
  fit = 'contain',
  maxHeight,
  pendingHeight = 96,
  className,
  onLoad,
  onError,
  ...props
}: AspectMediaProps): React.JSX.Element {
  const [remembered, setRemembered] = React.useState(() => knownNaturalSize(src))
  const [settled, setSettled] = React.useState(remembered !== null)
  const size = width && height ? { width, height } : remembered
  return (
    <span
      data-slot="aspect-media"
      data-media-state={settled ? 'settled' : 'loading'}
      className={cn(
        'relative block max-w-full overflow-hidden transition-[height] duration-200 [interpolate-size:allow-keywords] motion-reduce:transition-none',
        !settled && 'bg-foreground/6',
        className
      )}
      style={frameStyle({ size, ratio, maxHeight, pendingHeight })}
    >
      <img
        {...props}
        src={src}
        alt={alt}
        className={cn(
          'absolute inset-0 size-full transition-opacity duration-150 motion-reduce:transition-none',
          fit === 'cover' ? 'object-cover' : 'object-contain',
          !settled && 'opacity-0'
        )}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget
          // A drawing without its own size reports 0 and keeps the space it was given.
          if (naturalWidth > 0 && naturalHeight > 0) {
            const natural = { width: naturalWidth, height: naturalHeight }
            rememberNaturalSize(src, natural)
            setRemembered(natural)
          }
          setSettled(true)
          onLoad?.(event)
        }}
        onError={(event) => {
          // Shown so the alternative text can be read, without the room of a picture that never came.
          setRemembered(null)
          setSettled(true)
          onError?.(event)
        }}
      />
    </span>
  )
}

function frameStyle({
  size,
  ratio,
  maxHeight,
  pendingHeight
}: {
  size: { width: number; height: number } | null
  ratio: number | undefined
  maxHeight: number | undefined
  pendingHeight: number
}): React.CSSProperties {
  if (ratio) {
    return { width: '100%', aspectRatio: ratio, maxHeight }
  }
  if (!size) {
    return { width: '100%', height: pendingHeight, maxHeight }
  }
  const shape = size.width / size.height
  return {
    width: maxHeight ? Math.min(size.width, maxHeight * shape) : size.width,
    aspectRatio: shape
  }
}
