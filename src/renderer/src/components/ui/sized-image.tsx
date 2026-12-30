import * as React from 'react'
import { knownNaturalSize, rememberNaturalSize } from './natural-image-size'

/**
 * A picture that flows with text, as a plain `<img>` does, at its own size but never past `maxHeight`
 * or its column. It has that size before it arrives when the size is known: given, seen before, or
 * readable from a data: URL. One that fails gives the room back.
 */
export function SizedImage({
  src,
  alt,
  sizeKey = src,
  maxHeight,
  pendingHeight,
  width,
  height,
  style,
  onLoad,
  onError,
  ...props
}: Omit<React.ComponentProps<'img'>, 'src' | 'alt'> & {
  src: string | undefined
  alt: string
  /** Names the picture where its URL changes between visits, such as a blob: URL for a file. */
  sizeKey?: string
  maxHeight?: number
  /** Kept free for a picture whose size nothing knows yet. Leave out where it may be a small badge. */
  pendingHeight?: number
}): React.JSX.Element {
  // How this very source ended: with a size, or with none because it failed or has none of its own.
  const [outcome, setOutcome] = React.useState<{
    src: string | undefined
    size: { width: number; height: number } | null
  } | null>(null)
  const settled = outcome !== null && outcome.src === src
  // Only a picture still on its way may take a size from memory or from its header.
  const size = settled ? outcome.size : knownNaturalSize(sizeKey)
  const shape = size ? size.width / size.height : undefined
  // The document's own width or height stays; the picture's shape then gives the other one.
  const ownSize = width !== undefined || height !== undefined || !size || !shape
  return (
    <img
      {...props}
      src={src}
      alt={alt}
      width={width}
      height={height}
      style={{
        aspectRatio: shape,
        ...(ownSize
          ? null
          : {
              width: maxHeight ? Math.min(size.width, maxHeight * shape) : size.width,
              height: 'auto'
            }),
        ...(size || settled || !pendingHeight
          ? null
          : { minWidth: pendingHeight, minHeight: pendingHeight }),
        ...style
      }}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget
        const natural =
          naturalWidth > 0 && naturalHeight > 0
            ? { width: naturalWidth, height: naturalHeight }
            : null
        if (natural && sizeKey) {
          rememberNaturalSize(sizeKey, natural)
        }
        setOutcome({ src, size: natural })
        onLoad?.(event)
      }}
      onError={(event) => {
        setOutcome({ src, size: null })
        onError?.(event)
      }}
    />
  )
}
