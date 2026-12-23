import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  DIALOG_FADE_ONLY_CLASS,
  DIALOG_MOTION_CLASS,
  FADE_OVERLAY_MOTION_CLASS,
  POP_OVERLAY_MOTION_CLASS,
  SCRIM_MOTION_CLASS
} from './overlay-motion'

const mainCss = readFileSync(new URL('../../assets/main.css', import.meta.url), 'utf8')
const motionCss = readFileSync(new URL('./overlay-motion.css', import.meta.url), 'utf8')

function duration(classes: string, animation: string): number {
  return Number(new RegExp(`${animation}_(\\d+)ms`).exec(classes)?.[1])
}

it('defines the six curves and four durations every entrance reads', () => {
  for (const token of ['ease-out', 'ease-out-strong', 'ease-in', 'ease-in-out', 'ease-pop']) {
    expect(mainCss).toMatch(new RegExp(`--${token}: cubic-bezier\\(`))
  }
  expect(mainCss).toContain('--ease-spring: linear(')
  for (const token of ['--dur-press: 120ms', '--dur-small: 200ms', '--dur-medium: 300ms']) {
    expect(mainCss).toContain(token)
  }
  expect(mainCss).toContain('--dur-large: 400ms')
})

it('settles opacity before the shape stops, and leaves faster than it arrives', () => {
  const fade = duration(POP_OVERLAY_MOTION_CLASS, 'overlay-fade-in')
  const pop = duration(POP_OVERLAY_MOTION_CLASS, 'overlay-pop-in')
  const leave = duration(POP_OVERLAY_MOTION_CLASS, 'overlay-leave')
  expect(fade).toBeLessThan(pop)
  expect(leave).toBeLessThan(fade)
})

it('falls back to a 120ms fade for reduced motion on every layer', () => {
  for (const classes of [
    POP_OVERLAY_MOTION_CLASS,
    FADE_OVERLAY_MOTION_CLASS,
    `${DIALOG_MOTION_CLASS} ${DIALOG_FADE_ONLY_CLASS}`,
    SCRIM_MOTION_CLASS
  ]) {
    expect(classes).toContain('motion-reduce:data-[state=open]:animate-[overlay-fade-in_120ms')
    expect(classes).toContain('motion-reduce:data-[state=closed]:animate-[overlay-fade-out_120ms')
  }
  expect(mainCss).toMatch(/prefers-reduced-motion: reduce\) \{\s*:root \{[^}]*--dur-large: 120ms/)
})

it('has keyframes for each animation the classes name', () => {
  const classes = [POP_OVERLAY_MOTION_CLASS, DIALOG_MOTION_CLASS, SCRIM_MOTION_CLASS].join(' ')
  for (const [, name] of classes.matchAll(/(overlay-[a-z-]+?)_/g)) {
    expect(motionCss).toContain(`@keyframes ${name} {`)
  }
})
