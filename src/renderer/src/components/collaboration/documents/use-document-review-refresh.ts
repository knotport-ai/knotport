import { useEffect, useRef } from 'react'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'

/** Someone typing announces the same collection as a comment, so repeats are spaced out. */
const REFRESH_GAP_MS = 2_500

/** Runs at most once per gap, the first time without delay. */
function spacedRuns(run: () => void): { request: () => void; cancel: () => void } {
  let lastRun = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    request: () => {
      timer ??= setTimeout(
        () => {
          timer = undefined
          lastRun = Date.now()
          run()
        },
        Math.max(0, lastRun + REFRESH_GAP_MS - Date.now())
      )
    },
    cancel: () => clearTimeout(timer)
  }
}

/** Runs `refresh` now and after changes to this account's docs, the first one without delay. */
export function useDocumentReviewRefresh(
  api: CollaborationApi['documents'],
  account: string,
  refresh: (current: () => boolean) => Promise<void>
): void {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  }, [refresh])

  useEffect(() => {
    let alive = true
    const refreshes = spacedRuns(() => void latest.current(() => alive))
    void latest.current(() => alive)
    const dispose = api.subscribe((notice) => {
      if (notice.accountId === account) {
        refreshes.request()
      }
    })
    return () => {
      alive = false
      refreshes.cancel()
      dispose()
    }
  }, [api, account])
}
