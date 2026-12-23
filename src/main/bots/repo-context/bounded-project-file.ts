// Reads the start of a file that must really sit inside a folder: a link out of it (to a key, say) is
// never followed into an agent's context.
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

export type BoundedProjectFile = { text: string; truncated: boolean }

export async function readBoundedProjectFile(
  root: string,
  name: string,
  maxBytes: number
): Promise<BoundedProjectFile | null> {
  try {
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(join(root, name))])
    const inside = relative(realRoot, realFile)
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      return null
    }
    const file = await open(realFile, 'r')
    try {
      if (!(await file.stat()).isFile()) {
        return null
      }
      const buffer = Buffer.alloc(maxBytes + 1)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
      const truncated = bytesRead > maxBytes
      const text = buffer.subarray(0, Math.min(bytesRead, maxBytes)).toString('utf8')
      // A cut can split the last character.
      return { text: truncated ? text.replace(/\uFFFD+$/, '') : text, truncated }
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}
