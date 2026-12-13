import type { WithSyncAuth } from './people-account-ops'

export async function withDesktopSocialSession<T>(
  currentSession: () => object | null,
  isCurrentWindow: () => boolean,
  invoke: () => T | Promise<T>
): Promise<T> {
  if (!isCurrentWindow()) {
    throw new Error('The People request came from an unauthorized window.')
  }
  const session = currentSession()
  const assertCurrent = () => {
    if (!isCurrentWindow() || currentSession() !== session) {
      throw new Error('The People session changed. Open the conversation again.')
    }
  }
  let result: T
  try {
    result = await invoke()
  } catch (error) {
    assertCurrent()
    throw error
  }
  assertCurrent()
  return result
}

const OFF = { status: 'off' } as const

export function scopePeopleAuth(withAuth: WithSyncAuth, isCurrent: () => boolean): WithSyncAuth {
  return async (call) => {
    if (!isCurrent()) {
      return OFF
    }
    try {
      const result = await withAuth(async (auth) =>
        isCurrent() ? ({ status: 'ok', value: await call(auth) } as const) : OFF
      )
      return isCurrent() && result.status === 'ok' ? result.value : OFF
    } catch (error) {
      if (!isCurrent()) {
        return OFF
      }
      throw error
    }
  }
}
