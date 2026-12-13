// Shared pieces of the knotportd `electron` stand-in.
export const noop = (): void => {}

/** Object.assign would run getters at import, before knotportd sets up its app environment. */
export function withGetters<T extends object, G extends Record<string, () => unknown>>(
  target: T,
  getters: G
): T & { readonly [K in keyof G]: ReturnType<G[K]> } {
  for (const [name, get] of Object.entries(getters)) {
    Object.defineProperty(target, name, { get, enumerable: true, configurable: true })
  }
  return target as T & { readonly [K in keyof G]: ReturnType<G[K]> }
}

/** Any member an Electron module touches that knotportd has no counterpart for answers inertly. */
export function inert<T extends object>(known: Partial<T> = {}): T {
  return new Proxy(known as T, {
    get(target, property) {
      if (property in target) {
        return target[property as keyof T]
      }
      if (property === 'then' || typeof property === 'symbol') {
        return undefined
      }
      return noop
    }
  })
}
