import { Image as ImageIcon } from 'lucide-react'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import {
  acquireLocalImageSrcLease,
  getLocalImageCacheKey,
  loadLocalImageSrc,
  useLocalImageSrc
} from '../../../editor/document-images/useLocalImageSrc'
import type { ImagePreload } from '../../../editor/document-images/use-decoded-image-frame'
import { localImagePathToSrc } from '../../../editor/document-images/local-image-src-path'
import type { RuntimeFileOperationArgs } from '../../../../runtime/files/runtime-file-client-types'
import { chatImageAccess } from '../../../../lib/files/access/local-file-access'
import { classifyRemoteImageRefBlock } from '../../../../../../shared/native-chat/media/remote-chat-image-url'

export type ImageRef = Extract<NativeChatBlock, { type: 'image-ref' }>

// Roles do not prove who chose an auto-loaded path; main must validate local images by real file type.
export const TRANSCRIPT_IMAGE_ACCESS = chatImageAccess()

export function renderableImageSource(source: string | undefined): boolean {
  return Boolean(source && /^(?:https?|data|blob):/i.test(source))
}

export function transcriptImageIdentity(
  block: ImageRef,
  runtimeContext: RuntimeFileOperationArgs | null | undefined
): string {
  const remote = classifyRemoteImageRefBlock(block)
  const source = remote ? remote.url : block.url?.trim() || block.path
  const filePath = block.path ?? source ?? ''
  if (renderableImageSource(source)) {
    return `external\0${source ?? ''}`
  }
  return `${source ?? ''}\0${filePath}\0${
    runtimeContext === null
      ? 'unresolved'
      : runtimeContext === undefined
        ? 'pending'
        : getLocalImageCacheKey(source ?? '', runtimeContext.connectionId, runtimeContext)
  }`
}

export function transcriptImageLocalRawSrc(block: ImageRef | undefined): string | undefined {
  if (classifyRemoteImageRefBlock(block)) {
    return undefined
  }
  const url = block?.url?.trim() || undefined
  if (url) {
    return renderableImageSource(url) ? undefined : url
  }
  return block?.path ? localImagePathToSrc(block.path) : undefined
}

/** One image's bytes while `active`, read from its owner (a URL loads as itself). */
export function useTranscriptImageSrc(
  block: ImageRef | undefined,
  runtimeContext: RuntimeFileOperationArgs | null | undefined,
  active: boolean
): { source: string | undefined; displaySrc: string | undefined; external: boolean } {
  const remote = classifyRemoteImageRefBlock(block)
  const source = remote ? remote.url : block?.url?.trim() || block?.path
  const filePath = block?.path ?? source ?? ''
  const external = renderableImageSource(source)
  const localRawSrc = transcriptImageLocalRawSrc(block)
  const localSrc = useLocalImageSrc(
    active && !external && runtimeContext !== undefined ? localRawSrc : undefined,
    filePath,
    runtimeContext?.connectionId,
    runtimeContext,
    TRANSCRIPT_IMAGE_ACCESS
  )
  return { source, displaySrc: external && active ? source : localSrc, external }
}

/** Reads and decodes an image ahead of a step to it, through the same cache its tile reads. Only
 *  images a viewer can show are given here; a plain-http one is never fetched ahead. */
export function transcriptImagePreload(
  block: ImageRef,
  runtimeContext: RuntimeFileOperationArgs | null | undefined
): ImagePreload | null {
  const remote = classifyRemoteImageRefBlock(block)
  if (remote?.kind === 'http') {
    return null
  }
  const source = remote ? remote.url : block.url?.trim() || block.path
  if (!source) {
    return null
  }
  if (renderableImageSource(source)) {
    return { key: `external\0${source}`, resolve: () => source }
  }
  const rawSrc = transcriptImageLocalRawSrc(block)
  if (!rawSrc || !runtimeContext) {
    return null
  }
  const filePath = block.path ?? source
  const { connectionId } = runtimeContext
  return {
    key: transcriptImageIdentity(block, runtimeContext),
    resolve: () =>
      loadLocalImageSrc(rawSrc, filePath, connectionId, runtimeContext, TRANSCRIPT_IMAGE_ACCESS),
    lease: () =>
      acquireLocalImageSrcLease(
        rawSrc,
        filePath,
        connectionId,
        runtimeContext,
        TRANSCRIPT_IMAGE_ACCESS
      )
  }
}

export function ImageLabelChip({
  label,
  title = label
}: {
  label: string
  title?: string
}): React.JSX.Element {
  return (
    <div
      className="flex max-w-full items-center gap-1.5 rounded-md border border-border bg-chat-canvas px-2 py-1 text-xs text-chat-foreground-faint"
      title={title}
    >
      <ImageIcon className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </div>
  )
}
