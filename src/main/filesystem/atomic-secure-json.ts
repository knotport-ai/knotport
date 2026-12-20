import { randomBytes } from 'node:crypto'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
export async function writeAtomicSecureJsonAsync(
  targetPath: string,
  payload: unknown
): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 })
  const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(tmpFile, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 })
    if (process.platform !== 'win32') {
      await chmod(tmpFile, 0o600).catch(() => undefined)
    }
    await rename(tmpFile, targetPath)
  } catch (error) {
    await rm(tmpFile, { force: true }).catch(() => undefined)
    throw error
  }
}
