import type { BrowserWindow, WebContents } from 'electron'
import { saveRendererForUpdate } from './native-unload-coordinator'

/** Open windows whose page can hold unsaved work or typing, oldest first. */
const openWindows = new Set<WebContents>()
const confirmedCloses = new WeakSet<WebContents>()
// A window that held documents and then crashed or was destroyed never said they were saved.
let documentsUnaccountedFor = false

export type SavedWindows = {
  /** False once a window is open that was not part of the save. */
  covered: () => boolean
  release: () => void
}
export type WindowSaveResult =
  | { outcome: 'saved'; windows: SavedWindows }
  /** `failed`: a window refused, so its work is unsaved. `unknown`: nobody could answer for it. */
  | { outcome: 'failed' | 'unknown' }

export function trackEditableWindow(
  window: BrowserWindow,
  { holdsDocuments }: { holdsDocuments: boolean }
): void {
  const contents = window.webContents
  openWindows.add(contents)
  if (holdsDocuments) {
    // The new window restores what the last one kept, and answers for it from here on.
    documentsUnaccountedFor = false
  }
  window.once('closed', () => {
    openWindows.delete(contents)
    if (holdsDocuments) {
      documentsUnaccountedFor = !confirmedCloses.has(contents)
    }
  })
}

/** The page confirmed its close after its own save prompts, or took that back by staying open. */
export function setEditableWindowCloseConfirmed(contents: WebContents, confirmed: boolean): void {
  if (confirmed) {
    confirmedCloses.add(contents)
  } else {
    confirmedCloses.delete(contents)
  }
}

/** Saves every editable window and holds its input until released or `ended` aborts. A server outlives
 *  its windows, so only the desktop app needs the last closed one to have confirmed. */
export async function saveEditableWindowsForUpdate(
  closedMustConfirm: boolean,
  ended: AbortSignal
): Promise<WindowSaveResult> {
  const releases: (() => void)[] = []
  const saved = new WeakSet<WebContents>()
  const release = (): void => {
    for (const undo of releases.splice(0)) {
      undo()
    }
  }
  // At once: another window may take long to answer, and these must not stay frozen until it does.
  ended.addEventListener('abort', release, { once: true })
  const nextUnsaved = (): WebContents | undefined =>
    [...openWindows].find((contents) => !saved.has(contents))
  // One at a time: the pages share one durable checkpoint. A window opened meanwhile joins the queue.
  for (let contents = nextUnsaved(); contents; contents = nextUnsaved()) {
    const result = await saveRendererForUpdate(contents)
    if (result.outcome === 'saved') {
      saved.add(contents)
      releases.push(result.release)
    } else if (openWindows.has(contents)) {
      release()
      return result
    }
    if (ended.aborted) {
      release()
      return { outcome: 'unknown' }
    }
  }
  const closedUnconfirmed = (): boolean => closedMustConfirm && documentsUnaccountedFor
  if (closedUnconfirmed()) {
    release()
    return { outcome: 'unknown' }
  }
  return {
    outcome: 'saved',
    windows: {
      covered: () => !closedUnconfirmed() && nextUnsaved() === undefined,
      release
    }
  }
}
