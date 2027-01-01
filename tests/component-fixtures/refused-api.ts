import { expect, type Page } from '@playwright/test'

/**
 * Holds every one of these `window.api` calls until `refuse` fails them all at once; later calls run for
 * real. `runtime.call:<method>` is one method of the runtime's, whose other methods answer as usual.
 */
export async function refuseApi(page: Page, calls: readonly string[]) {
  const handle = await page.evaluateHandle((wanted) => {
    let refused = false
    let calls = 0
    const held: ((error: Error) => void)[] = []
    const byPath = new Map<string, Set<string> | null>()
    for (const call of wanted) {
      const [path, method] = call.split(':')
      const methods = byPath.has(path) ? byPath.get(path) : new Set<string>()
      byPath.set(path, method && methods ? methods.add(method) : null)
    }
    for (const [path, methods] of byPath) {
      const keys = path.split('.')
      const name = keys.pop() ?? ''
      const owner = keys.reduce<object>((target, key) => Reflect.get(target, key), window.api)
      const original: unknown = Reflect.get(owner, name)
      if (typeof original !== 'function') {
        throw new Error(`window.api.${path} is not a method`)
      }
      const holds = (args: unknown[]): boolean => {
        const request: unknown = args[0]
        const method =
          typeof request === 'object' && request !== null ? Reflect.get(request, 'method') : null
        return methods === null || methods.has(String(method))
      }
      Reflect.set(owner, name, (...args: unknown[]) => {
        calls += holds(args) ? 1 : 0
        return refused || !holds(args)
          ? Reflect.apply(original, owner, args)
          : new Promise((_resolve, reject) => {
              held.push(reject)
            })
      })
    }
    return {
      calls: () => calls,
      heldCalls: () => held.length,
      refuse: () => {
        refused = true
        held.splice(0).forEach((reject) => reject(new Error('service busy')))
      }
    }
  }, calls)
  return {
    untilCalled: () =>
      expect
        .poll(() => handle.evaluate((held) => held.heldCalls()), {
          message: `${calls.join(', ')} is called`
        })
        .toBeGreaterThanOrEqual(calls.length),
    refuse: () => handle.evaluate((held) => held.refuse()),
    /** How many of these calls the page has made, held or not. */
    calls: () => handle.evaluate((held) => held.calls())
  }
}
