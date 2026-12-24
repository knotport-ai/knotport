import { formatFileSize } from '../../../../../shared/text/format-bytes'

/** The extension as a format name (`MD`, `HTML`), or `File` when there is none. */
export function nativeChatFileType(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : 'File'
}

/** Null for messages sent before sizes were recorded. */
export function fileAttachmentSize(sizeBytes: number | undefined): string | null {
  return sizeBytes && sizeBytes > 0 ? formatFileSize(sizeBytes) : null
}

const TAIL_BEFORE_EXTENSION = 6

/**
 * Splits a name so a narrow file shortens the middle: the head may truncate, while the tail keeps the extension and
 * the characters before it, where versions and dates usually are.
 */
export function splitFileAttachmentName(name: string): { head: string; tail: string } {
  const characters = Array.from(name)
  const dot = characters.lastIndexOf('.')
  const extension = dot > 0 ? characters.length - dot : 0
  const tail = (extension <= 10 ? extension : 0) + TAIL_BEFORE_EXTENSION
  // A name little longer than its own tail has no middle worth giving up.
  if (characters.length <= tail + 8) {
    return { head: name, tail: '' }
  }
  return { head: characters.slice(0, -tail).join(''), tail: characters.slice(-tail).join('') }
}
