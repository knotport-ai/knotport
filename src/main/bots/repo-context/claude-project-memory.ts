// Claude Code's own memory of a repository (`<config>/projects/<encoded path>/memory/`), read so a bot,
// which runs in its home, can consult what its owner's sessions there learned. Never written.
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { encodeClaudeProjectPaths } from '../../ai-vault/scanners/claude/claude-project-dir-encoding'
import { readBoundedProjectFile } from './bounded-project-file'

export const CLAUDE_PROJECT_MEMORY = { indexBytes: 16_000, topics: 100 } as const

export type ClaudeProjectMemory = {
  directory: string
  /** The start of MEMORY.md; null when the folder has notes but no index. */
  index: string | null
  truncated: boolean
  /** The other notes, by file name; read one from `directory`. */
  topics: string[]
}

export function claudeConfigDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude')
}

/** Null when Claude Code keeps no memory for this path. */
export async function readClaudeProjectMemory(
  repoPath: string,
  configDirectory = claudeConfigDirectory()
): Promise<ClaudeProjectMemory | null> {
  for (const bucket of encodeClaudeProjectPaths(repoPath)) {
    const directory = join(configDirectory, 'projects', bucket, 'memory')
    const names = await readdir(directory).catch(() => null)
    if (!names) {
      continue
    }
    const index = await readBoundedProjectFile(
      directory,
      'MEMORY.md',
      CLAUDE_PROJECT_MEMORY.indexBytes
    )
    const topics = names.filter((name) => name.endsWith('.md') && name !== 'MEMORY.md').toSorted()
    if (index || topics.length > 0) {
      return {
        directory,
        index: index?.text ?? null,
        truncated: index?.truncated ?? false,
        topics: topics.slice(0, CLAUDE_PROJECT_MEMORY.topics)
      }
    }
  }
  return null
}
