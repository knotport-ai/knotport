import { describe, expect, it } from 'vitest'
import { buildSenderNameClasses, senderNameHue } from './sender-name-classes'

describe('buildSenderNameClasses', () => {
  it('gives a sender the same hue whatever order the names come in', () => {
    const forward = buildSenderNameClasses(['Alice', 'Bob', 'Carol'])
    const reversed = buildSenderNameClasses(['Carol', 'Bob', 'Alice', 'Bob'])
    expect([...reversed].sort()).toEqual([...forward].sort())
  })

  it('keeps hues apart until every one is taken', () => {
    const colliding: string[] = []
    for (let candidate = 0; colliding.length < 8; candidate += 1) {
      const name = `sender-${candidate}`
      if (senderNameHue(name) === 0) {
        colliding.push(name)
      }
    }
    expect(new Set(buildSenderNameClasses(colliding.slice(0, 7)).values()).size).toBe(7)
    expect(buildSenderNameClasses(colliding).size).toBe(8)
  })
})
