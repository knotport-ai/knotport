type Answer<T, E> = { ok: true; value: T } | { ok: false; error: E }

/** An invite request that never throws: no service in this window reads as signed out, and a request that
 *  broke off as unreachable. */
export async function settledInviteCall<T, E>(
  call: Promise<Answer<T, E>> | undefined
): Promise<Answer<T, E | { kind: 'off' } | { kind: 'unreachable' }>> {
  try {
    return (await call) ?? { ok: false, error: { kind: 'off' } }
  } catch {
    return { ok: false, error: { kind: 'unreachable' } }
  }
}
