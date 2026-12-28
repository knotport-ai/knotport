import { expect, type Page } from '@playwright/test'

/**
 * Holds every call to one `window.api` method (such as `mcpServers.list`) until released, so late data
 * becomes a step of the test. Released calls run for real, as do later ones.
 */
export async function deferApi(page: Page, path: string) {
  const handle = await page.evaluateHandle((apiPath) => {
    const keys = apiPath.split('.')
    const method = keys.pop() ?? ''
    const owner = keys.reduce<object>((target, key) => Reflect.get(target, key), window.api)
    const original: unknown = Reflect.get(owner, method)
    if (typeof original !== 'function') {
      throw new Error(`window.api.${apiPath} is not a method`)
    }
    let released = false
    let running = 0
    const held: (() => void)[] = []
    const run = async (args: unknown[]): Promise<unknown> => {
      running++
      try {
        return await Reflect.apply(original, owner, args)
      } finally {
        running--
      }
    }
    Reflect.set(owner, method, (...args: unknown[]) =>
      released
        ? run(args)
        : new Promise((resolve, reject) => {
            held.push(() => {
              run(args).then(resolve, reject)
            })
          })
    )
    return {
      heldCalls: () => held.length,
      runningCalls: () => running,
      release: () => {
        released = true
        held.splice(0).forEach((run) => run())
      }
    }
  }, path)
  return {
    /** Waits until the page has made the call, so releasing it is what brings the data. */
    untilCalled: () =>
      expect
        .poll(() => handle.evaluate((held) => held.heldCalls()), { message: `${path} is called` })
        .toBeGreaterThan(0),
    release: () => handle.evaluate((held) => held.release()),
    /** Waits until every released call has its answer, which may look the same as the one before. */
    untilAnswered: () =>
      expect
        .poll(() => handle.evaluate((held) => held.heldCalls() + held.runningCalls()), {
          message: `${path} is answered`
        })
        .toBe(0)
  }
}
