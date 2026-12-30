import { SizedImage } from '@/components/ui/sized-image'
import { createContext, useContext } from 'react'
import type { ExtraProps } from 'react-markdown'
import {
  getLocalImageSrcCacheKey,
  isExternalUrl,
  useLocalImageSrcResult
} from '../../document-images/useLocalImageSrc'
import type { MarkdownCarouselImageContext } from '../../document-images/markdown-image-carousel-export'
import { documentResourceAccess } from '@/lib/files/access/local-file-access'

export type MarkdownPreviewImageContextValue = {
  imageContext: MarkdownCarouselImageContext
  onModifierClick?: (event: React.MouseEvent<HTMLImageElement>, src?: string) => boolean
}

export const MarkdownPreviewImageContext = createContext<MarkdownPreviewImageContextValue>({
  imageContext: { filePath: '' }
})

export function MarkdownPreviewImage({
  node: _node,
  src,
  alt,
  ...props
}: React.ComponentProps<'img'> & ExtraProps): React.JSX.Element {
  const { imageContext, onModifierClick } = useContext(MarkdownPreviewImageContext)
  const { filePath, runtimeContext } = imageContext
  // Why: preview images come from document text, so main limits them to the document's roots.
  const access = documentResourceAccess(filePath)
  const { src: resolvedSrc, status } = useLocalImageSrcResult(
    src,
    filePath,
    undefined,
    runtimeContext,
    access
  )
  // A local file is shown through a new blob: URL each time, so its size goes by the file on its host.
  const identity =
    src && isExternalUrl(src)
      ? src
      : (getLocalImageSrcCacheKey(src, filePath, undefined, runtimeContext, access) ?? undefined)
  return (
    <SizedImage
      {...props}
      src={resolvedSrc}
      alt={alt ?? ''}
      // A file that cannot be read never gets a URL, so no error event would free its room.
      sizeKey={status === 'failed' ? undefined : identity}
      onClick={(event) => void onModifierClick?.(event, src)}
    />
  )
}
