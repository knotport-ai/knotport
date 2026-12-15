import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A handler missing from the lazy list is never registered, and its page silently shows nothing.
describe('lazy phone pairing channels', () => {
  it('lists every channel the phone pairing module handles', () => {
    const read = (name: string): string => readFileSync(join(__dirname, name), 'utf8')
    const handled = [
      ...(read('mobile.ts') + read('mobile-gateway.ts')).matchAll(/ipc\.handle\(\s*'(mobile:\w+)'/g)
    ].map((m) => m[1])
    const listed = read('register-lazy-mobile-handlers.ts')
    expect(handled).toContain('mobile:gatewayLink')
    expect(handled.filter((channel) => !listed.includes(`'${channel}'`))).toEqual([])
  })
})
