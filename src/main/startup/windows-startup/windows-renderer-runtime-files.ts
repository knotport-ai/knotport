import { app } from 'electron'
import { open } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { handleMainProcessPreflightFailure } from '../main-process-preflight-failure'

/** Every renderer delay-loads this at child init; without it each one dies with 0x80000003 before any page loads. */
const RENDERER_RUNTIME_FILES = ['ffmpeg.dll'] as const

async function isReadableNonEmptyFile(path: string): Promise<boolean> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) {
    return false
  }
  try {
    return (await file.stat()).size > 0
  } catch {
    return false
  } finally {
    await file.close()
  }
}

/** First renderer runtime file beside the exe that is missing, empty, or locked, as an unfinished update leaves it. */
export async function findUnusableRendererRuntimeFile(execPath: string): Promise<string | null> {
  const exeDir = dirname(execPath)
  for (const name of RENDERER_RUNTIME_FILES) {
    if (!(await isReadableNonEmptyFile(join(exeDir, name)))) {
      return name
    }
  }
  return null
}

/** False once it has told the user to let an unfinished update complete; exiting also releases the installer's files. */
export async function ensureWindowsRendererRuntimeFiles(isServeMode: boolean): Promise<boolean> {
  if (process.platform !== 'win32' || !app.isPackaged || isServeMode) {
    return true
  }
  const fileName = await findUnusableRendererRuntimeFile(process.execPath)
  if (!fileName) {
    return true
  }
  const message =
    `Knotport's installation is incomplete: ${fileName} is missing, empty, or in use. ` +
    'If Knotport is updating, wait for the installer to finish, then open Knotport again. ' +
    'Otherwise, reinstall Knotport.'
  console.error(`[startup] ${message}`)
  handleMainProcessPreflightFailure(new Error(message))
  return false
}
