import { expect, it } from 'vitest'
import { ResourceSocketFrames } from './resource-socket-frames'

it('handles a split UTF-8 character, a burst and a partial final line', () => {
  const frames = new ResourceSocketFrames(() => new Error('oversized'))
  const input = Buffer.from('"café"\n1\n2')
  for (const byte of input.subarray(0, 5)) {
    expect([...frames.read(Buffer.of(byte))]).toEqual([])
  }
  const results = [...frames.read(input.subarray(5))]
  expect(results.map((frame) => frame.toString())).toEqual(['"café"', '1'])
  expect(results[1].buffer).toBe(input.buffer)
  expect([...frames.read(Buffer.from('3\n'))]).toEqual([Buffer.from('23')])
})

it('enforces the exclusive byte limit across chunks and resets it after a newline', () => {
  const frames = new ResourceSocketFrames(() => new Error('oversized'))
  const nearLimit = Buffer.alloc(256 * 1024 - 1, 32)
  expect([...frames.read(nearLimit)]).toEqual([])
  expect([...frames.read(Buffer.from('\n1\n'))].map((part) => part.length)).toEqual([
    nearLimit.length,
    1
  ])
  expect([...frames.read(nearLimit)]).toEqual([])
  expect(() => [...frames.read(Buffer.from('1\n'))]).toThrow('oversized')
})
