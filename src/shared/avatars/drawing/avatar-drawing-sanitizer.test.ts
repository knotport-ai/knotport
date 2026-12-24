import { describe, expect, it } from 'vitest'
import {
  avatarDrawingInReply,
  safeAvatarDrawing,
  sanitizeAvatarDrawing,
  serializeAvatarDrawing
} from './avatar-drawing-sanitizer'

const drawing = (inside: string, attributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 120 120" ${attributes}>${inside}<circle cx="60" cy="60" r="9" fill="#123"/></svg>`

const stripped: Record<string, string> = {
  script: drawing('<script>PWNED=1</script>'),
  'script in a group': drawing('<g><script href="data:text/javascript,PWNED=1"/></g>'),
  onload: drawing('', 'onload="PWNED=1"'),
  onclick: drawing('<rect width="9" height="9" onclick="PWNED=1"/>'),
  foreignObject: drawing(
    '<foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="x"/></foreignObject>'
  ),
  'html child': drawing('<img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="PWNED=1"/>'),
  'allowed name in another namespace': drawing(
    '<path xmlns="http://www.w3.org/1999/xhtml" d="M0 0h1"/>'
  ),
  'prefixed script': drawing('<svg:script xmlns:svg="http://www.w3.org/2000/svg">x</svg:script>'),
  style: drawing('<style>@import url(https://example.com/x.css)</style>'),
  'style attribute': drawing(
    '<rect width="9" height="9" style="fill:url(https://example.com/x)"/>'
  ),
  'remote image': drawing('<image href="https://example.com/x.png" width="9" height="9"/>'),
  'remote use': drawing('<use href="https://example.com/x.svg#a"/>'),
  'xlink use': drawing('<use xlink:href="data:image/svg+xml;base64,AAAA#a"/>'),
  link: drawing('<a href="javascript:PWNED=1"><text>x</text></a>'),
  'remote fill': drawing('<rect width="9" height="9" fill="url(https://example.com/#a)"/>'),
  'remote clip': drawing('<g clip-path="url(//example.com/#a)"><path d="M0 0h1"/></g>'),
  'escaped remote fill': drawing('<rect width="9" height="9" fill="url(&#104;ttps://x/#a)"/>'),
  'animate href': drawing('<animate attributeName="href" to="javascript:PWNED=1"/>'),
  'set onload': drawing('<set attributeName="onload" to="PWNED=1"/>'),
  filter: drawing('<filter id="f"><feImage href="https://example.com/x"/></filter>'),
  'nested svg': drawing('<svg><circle r="3"/></svg>'),
  'CSS in a transform': drawing(
    '<g transform="translate(1);background:url(//example.com)"><path d="M0 0h1"/></g>'
  ),
  class: drawing('<g class="fixed inset-0"><path d="M0 0h1"/></g>'),
  'unknown motion group': drawing('<g data-anim="x onload=1"><path d="M0 0h1"/></g>'),
  'inherited property name': drawing('<constructor/><g toString="1"><path d="M0 0h1"/></g>')
}

const refused: Record<string, [string, string]> = {
  doctype: [`<!DOCTYPE svg [<!ENTITY a "aaaa">]>${drawing('&a;')}`, 'doctype'],
  stylesheet: [`<?xml-stylesheet href="https://example.com/x.css"?>${drawing('')}`, 'doctype'],
  'another document': ['<html xmlns="http://www.w3.org/1999/xhtml"/>', 'not-svg'],
  'cut off': [drawing('').slice(0, -20), 'not-svg'],
  'crossed tags': [drawing('<g><defs></g></defs>'), 'not-svg'],
  'unquoted attribute': [drawing('<path d=M0/>'), 'not-svg'],
  'repeated attribute': [drawing('<path d="M0 0" d="M1 1"/>'), 'not-svg'],
  'two documents': [drawing('') + drawing(''), 'not-svg'],
  'too long': [drawing('<path d="M0 0"/>'.repeat(4000)), 'too-big'],
  'too many shapes': [drawing('<path d="M0 0"/>'.repeat(700)), 'too-complex'],
  'too deep': [drawing('<g>'.repeat(40) + '</g>'.repeat(40)), 'too-complex'],
  'no shapes': ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"/>', 'empty'],
  'huge view box': [drawing('').replace('0 0 120 120', '0 0 1e9 1'), 'view-box'],
  'broken view box': [drawing('').replace('0 0 120 120', '0 0 a 1'), 'view-box']
}

const UNSAFE =
  /script|foreignobject|image|<use|href|on\w+=|style|example\.com|javascript|class=|<a |animate|<set|filter|<svg.*<svg|xhtml|&#/i

describe('sanitizeAvatarDrawing', () => {
  it.each(Object.entries(stripped))('leaves out %s and keeps the drawing', (_, text) => {
    const clean = sanitizeAvatarDrawing(text)
    expect(clean.dropped).not.toEqual([])
    const out = serializeAvatarDrawing(clean)
    expect(out).not.toMatch(UNSAFE)
    expect(out).toContain('<circle cx="60" cy="60" r="9" fill="#123"/>')
  })

  it.each(Object.entries(refused))('refuses %s', (_, [text, refusal]) => {
    expect(() => sanitizeAvatarDrawing(text)).toThrow(expect.objectContaining({ refusal }))
    expect(safeAvatarDrawing(text)).toBeNull()
  })

  it('keeps shapes, local gradients and motion groups, and is stable when run again', () => {
    const text = drawing(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><!-- hair --><g data-anim="head" transform="translate(-15 14) rotate(18 60 66)"><path d="M1 2C3 4 5 6 7 8Z" fill="url(#g)"/></g>'
    )
    const once = safeAvatarDrawing(text)!
    expect(once).toContain('data-anim="head" transform="translate(-15 14) rotate(18 60 66)"')
    expect(once).toContain('<linearGradient id="d-g">')
    expect(once).toContain('fill="url(#d-g)"')
    expect(once).not.toContain('hair')
    expect(safeAvatarDrawing(once)).toBe(once)
  })

  it('reads a drawing that leaves the namespace out and names it on the way out', () => {
    const text = drawing('').replace(/ xmlns="[^"]*"/, '')
    expect(text).not.toContain(' xmlns=')
    expect(safeAvatarDrawing(text)).toBe(safeAvatarDrawing(drawing('')))
  })

  it('answers a hostile transform quickly', () => {
    const started = performance.now()
    sanitizeAvatarDrawing(drawing(`<g transform="${'rotate(1) '.repeat(110)}x"/>`))
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('finds the drawing inside a reply', () => {
    expect(avatarDrawingInReply(`Here:\n\`\`\`svg\n${drawing('')}\n\`\`\``)).toContain('<circle')
    expect(avatarDrawingInReply('I can’t draw that.')).toBeNull()
  })
})
