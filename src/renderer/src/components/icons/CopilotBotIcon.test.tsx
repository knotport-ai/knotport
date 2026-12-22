// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { CopilotBotIcon } from './CopilotBotIcon'

it('gives each Copilot face its own two transparent eye cutouts', () => {
  const { container } = render(
    <>
      <CopilotBotIcon />
      <CopilotBotIcon />
    </>
  )
  const faces = container.querySelectorAll('svg')
  expect(faces).toHaveLength(2)
  const ids = new Set<string>()
  for (const face of faces) {
    const mask = face.querySelector('mask')!
    expect(mask.id).toBeTruthy()
    ids.add(mask.id)
    expect(face.getAttribute('fill')).toBe('currentColor')
    const head = face.querySelector('ellipse')!
    expect(head.getAttribute('mask')).toBe(`url(#${mask.id})`)
    expect(['cx', 'cy', 'rx', 'ry'].map((key) => head.getAttribute(key))).toEqual([
      '12',
      '12.2',
      '9.3',
      '8.3'
    ])
    const eyes = Array.from(mask.querySelectorAll('circle'), (eye) =>
      ['cx', 'cy', 'r'].map((key) => eye.getAttribute(key))
    )
    expect(eyes).toEqual([
      ['8.6', '12.3', '2.2'],
      ['15.4', '12.3', '2.2']
    ])
  }
  expect(ids.size).toBe(2)
})

it('keeps generic sparkle icons out of desktop and mobile UI', () => {
  const forbidden =
    /\b(?:import|export)\s+(?:\w+\s*,\s*)?\{[^}]*\b(?:Lucide)?(?:Wand)?Sparkles?(?:Icon)?\b[^}]*\}\s*from\s*['"]lucide-react(?:-native)?['"]/
  const violations: string[] = []
  for (const root of ['src/renderer', 'mobile/src']) {
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (/\.[jt]sx?$/.test(file) && !/\.(test|generated)\./.test(file)) {
        const path = join(root, file)
        const source = readFileSync(path, 'utf8')
        if (source.includes('lucide-react') && forbidden.test(source)) {
          violations.push(path)
        }
      }
    }
  }
  expect(violations).toEqual([])
})
