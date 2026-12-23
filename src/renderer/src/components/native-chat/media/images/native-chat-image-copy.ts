import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  clipboardImageCopyErrorDescription,
  copyImageToClipboard
} from '@/lib/clipboard/images/clipboard-image-copy'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'

/** The chat context menu offers "Copy image" for elements carrying this attribute. */
const COPY_IMAGE_SRC_SELECTOR = '[data-native-chat-copy-image-src]'

export function copyableNativeChatImageSrc(src: string | undefined): string | undefined {
  // The remote web client's image clipboard write is a no-op; Electron and Tauri support native image copy.
  return isRemoteWebClientLocation() ? undefined : src
}

export type NativeChatCopyImage = () => Promise<Blob>

async function readImageBlob(src: string): Promise<Blob> {
  const response = await fetch(src)
  if (!response.ok) {
    throw new Error(`Image request failed (HTTP ${response.status})`)
  }
  const blob = await response.blob()
  if (blob.type.split(';', 1)[0] === 'text/html') {
    throw new Error('The image URL returned a web page')
  }
  return blob
}

/** Captures revocable sources now; remote URLs are read only when copying is selected. `within` reads
 *  the first image inside `target` instead of the one around it. */
export function readNativeChatCopyImage(
  target: EventTarget | null,
  { within = false }: { within?: boolean } = {}
): NativeChatCopyImage | undefined {
  const element =
    target instanceof Element
      ? within
        ? target.querySelector(COPY_IMAGE_SRC_SELECTOR)
        : target.closest(COPY_IMAGE_SRC_SELECTOR)
      : null
  const src = element?.getAttribute('data-native-chat-copy-image-src')
  if (!src) {
    return undefined
  }
  if (/^https?:/i.test(src)) {
    return () => readImageBlob(src)
  }
  const image = readImageBlob(src)
  // Why: a read the user never copies must not surface as an unhandled rejection.
  image.catch(() => {})
  return () => image
}

/** Keeps an image preview open through clicks on the chat context menu. */
export function keepPreviewOpenForChatMenu(event: {
  target: EventTarget | null
  preventDefault: () => void
}): void {
  // Why: the menu portals outside the preview, so Radix counts a click on it as outside.
  if (event.target instanceof Element && event.target.closest('[data-native-chat-context-menu]')) {
    event.preventDefault()
  }
}

/** `quiet` leaves the success to a button that shows its own check. */
export async function copyNativeChatImage(
  image: NativeChatCopyImage,
  { quiet = false }: { quiet?: boolean } = {}
): Promise<boolean> {
  try {
    await copyImageToClipboard(await image())
    if (!quiet) {
      toast.success(translate('components.native-chat.composer.imageCopied', 'Image copied'))
    }
    return true
  } catch (error) {
    toast.error(
      translate('components.native-chat.composer.copyImageFailed', "Couldn't copy image"),
      { description: clipboardImageCopyErrorDescription(error) }
    )
    return false
  }
}
