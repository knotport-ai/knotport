import { NATIVE_FILE_DROP_MAX_PATHS } from '../../../file-import/native-file-drop'

const MAX_LINE_LENGTH = 4096

function unquoted(line: string): string {
  const quoted = /^(["'])(.*)\1$/.exec(line)
  return quoted ? quoted[2]! : line
}

function fileUrlPath(line: string, windows: boolean): string | null {
  let url: URL
  try {
    url = new URL(line)
  } catch {
    return null
  }
  if (url.protocol !== 'file:' || (url.hostname !== '' && url.hostname !== 'localhost')) {
    return null
  }
  let path: string
  try {
    path = decodeURIComponent(url.pathname)
  } catch {
    return null
  }
  if (!windows) {
    return path
  }
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1).replaceAll('/', '\\') : null
}

function localPath(line: string, windows: boolean): string | null {
  const text = unquoted(line)
  if (/^file:\/\//i.test(text)) {
    return fileUrlPath(text, windows)
  }
  if (windows) {
    return /^(?:[A-Za-z]:[\\/]|\\\\[^\\]+\\)/.test(text) ? text : null
  }
  // A terminal drag escapes spaces and shell characters with backslashes.
  return text.startsWith('/') ? text.replace(/\\(.)/g, '$1') : null
}

/** The absolute local paths a paste holds alone, one per line (`file://` links decoded, quotes and
 *  shell escapes removed), or null when it says anything else. */
export function pastedLocalFilePaths(text: string, windows: boolean): string[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0 || lines.length > NATIVE_FILE_DROP_MAX_PATHS) {
    return null
  }
  const paths: string[] = []
  for (const line of lines) {
    const path = line.length <= MAX_LINE_LENGTH ? localPath(line, windows) : null
    if (!path || path.includes('\0')) {
      return null
    }
    paths.push(path)
  }
  return paths
}
