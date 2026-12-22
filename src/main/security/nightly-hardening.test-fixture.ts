import { onTestFinished } from 'vitest'

/** Runs the current test as a Nightly build that opted into OS hardening. */
export function hardenForThisTest(): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the build constant named here is read or written.
  const scope = globalThis as { KNOTPORT_BUILD_IDENTITY?: string }
  const saved = {
    identity: scope.KNOTPORT_BUILD_IDENTITY,
    hardening: process.env.KNOTPORT_NIGHTLY_OWNER_HARDENING
  }
  scope.KNOTPORT_BUILD_IDENTITY = 'nightly'
  process.env.KNOTPORT_NIGHTLY_OWNER_HARDENING = '1'
  onTestFinished(() => {
    if (saved.identity === undefined) {
      delete scope.KNOTPORT_BUILD_IDENTITY
    } else {
      scope.KNOTPORT_BUILD_IDENTITY = saved.identity
    }
    if (saved.hardening === undefined) {
      delete process.env.KNOTPORT_NIGHTLY_OWNER_HARDENING
    } else {
      process.env.KNOTPORT_NIGHTLY_OWNER_HARDENING = saved.hardening
    }
  })
}
