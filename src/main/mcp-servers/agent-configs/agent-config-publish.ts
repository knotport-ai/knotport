import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  removeAgentConfigIfUnchanged,
  writeAgentConfigIfUnchanged,
  type AgentConfigRemoval
} from './agent-config-file-write'

/** Writes `next` (null deletes the file) only while the file still holds `current`. */
export async function publishAgentConfig(
  path: string,
  next: string | null,
  current: string | null,
  removal: AgentConfigRemoval
): Promise<boolean> {
  if (current === null) {
    await mkdir(dirname(path), { recursive: true })
    try {
      await writeFile(path, next ?? '', { flag: 'wx', mode: 0o600, flush: true })
      return true
    } catch (error) {
      if (errnoCodeOrUnknown(error) === 'EEXIST') {
        return false
      }
      throw error
    }
  }
  return next === null
    ? await removeAgentConfigIfUnchanged(path, current, removal)
    : await writeAgentConfigIfUnchanged(path, next, current)
}
