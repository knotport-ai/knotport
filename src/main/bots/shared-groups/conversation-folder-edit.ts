// Which file edits a chat held to someone other than the owner may make without asking: new results in
// the folder that belongs to its conversation, and nothing a later launch there would obey.
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const FILE_EDIT_TOOLS: ReadonlyMap<string, string> = new Map([
  ['Write', 'file_path'],
  ['Edit', 'file_path'],
  ['MultiEdit', 'file_path'],
  ['NotebookEdit', 'notebook_path']
])

/** Agents read these as instructions or settings, so writing one outlasts the request that asked. */
const AGENT_INSTRUCTION_FILE = /^(?:claude|agents|gemini)(?:\.local|\.override)?\.md$/i

/** The real location `path` would be written to: its nearest existing folder, links followed. */
async function realTarget(path: string): Promise<string> {
  const missing: string[] = []
  for (let at = path; ; at = dirname(at)) {
    try {
      return join(await realpath(at), ...missing)
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code !== 'ENOENT' || dirname(at) === at) {
        throw error
      }
      missing.unshift(basename(at))
    }
  }
}

export async function isConversationFolderEdit(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  folder: string
): Promise<boolean> {
  const field = FILE_EDIT_TOOLS.get(toolName)
  const named = field ? input[field] : undefined
  if (typeof named !== 'string' || !named || named.includes('\0') || named.startsWith('~')) {
    return false
  }
  try {
    const [root, target] = await Promise.all([realpath(folder), realTarget(resolve(folder, named))])
    const inside = relative(root, target)
    if (!inside || isAbsolute(inside)) {
      return false
    }
    const parts = inside.split(sep)
    // A dot name covers a step out of the folder, and settings such as .claude and .git.
    return !parts.some((part) => part.startsWith('.') || AGENT_INSTRUCTION_FILE.test(part))
  } catch {
    return false
  }
}
