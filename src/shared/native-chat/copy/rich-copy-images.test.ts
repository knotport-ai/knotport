// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_CHAT_SECRET_PROPS } from '../input/quotes/native-chat-quote-selection'
import { copied, mountChat, reply, selectAllOf } from './rich-copy-dom.test-fixture'
import { readRichChatSelection } from './rich-copy-selection'

afterEach(() => {
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
  document.body.innerHTML = ''
})

const WEB = 'https://example.com/a.png'
/** A picture of the message as chat draws it, in the button that opens it larger. */
const picture = (src: string, name: string, around = ''): string =>
  `<button data-native-chat-image-alt="${name}" ${around}><img src="${src}" alt="${name || 'Image'}"></button>`
/** The same picture before it is loaded: its name, drawn as words. */
const unloaded = (name: string): string =>
  `<button data-native-chat-image-alt="${name}"><span>${name}</span></button>`

const htmlOf = (body: string): string => {
  const root = mountChat(reply(body))
  return copied(selectAllOf(root), root).html
}

describe('a picture of the message', () => {
  it('travels when any computer can open it, with the name its author gave it', () => {
    const root = mountChat(reply(`<p>See ${picture(WEB, 'A chart')} here</p>`))
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'See here',
      html: `See <img src="${WEB}" alt="A chart"> here`
    })
    expect(htmlOf(`<p>See ${picture(WEB, '')} here</p>`)).toBe(`See <img src="${WEB}" alt=""> here`)
    expect(
      htmlOf(
        `<p>See <a href="https://example.com"><img src="${WEB}" alt="A chart" data-native-chat-image-alt="A chart"></a></p>`
      )
    ).toBe(`See <a href="https://example.com"><img src="${WEB}" alt="A chart"></a>`)
  })

  it.each(['blob:x', 'file:///example/workspace/plan.png', 'data:image/png;base64,AA=='])(
    'leaves nothing of itself, not even its file name, when it is drawn from %s',
    (src) => {
      const root = mountChat(reply(`<p>See ${picture(src, 'plan.png')} here</p>`))
      expect(copied(selectAllOf(root), root)).toEqual({ text: 'See here', html: 'See here' })
    }
  )

  it('leaves no empty line, link or space where it stood', () => {
    const local = picture('blob:x', 'plan.png')
    const root = mountChat(
      reply(`<p>One</p><p>${local}</p><p>${local} two</p><p><strong>${local}</strong></p>`)
    )
    expect(copied(selectAllOf(root), root)).toEqual({
      text: 'One\n\ntwo',
      html: '<p>One</p><p>two</p>'
    })
    expect(htmlOf(`<p>See <a href="https://example.com">${local}</a> here</p>`)).toBe('See here')
  })

  it('stays as its name while that is what the reader sees of it', () => {
    expect(htmlOf(`<p>See ${unloaded('A plan')} here</p>`)).toBe('See A plan here')
    expect(
      htmlOf(
        '<p>See <span data-native-chat-image-alt="A chart"><span>A chart</span><span>tracker.example</span><button>Load image</button></span> here</p>'
      )
    ).toBe('See A chart here')
  })

  it('has its name looked for only between the words around it', () => {
    const local = picture('blob:x', 'plan')
    expect(htmlOf(`<p>The plan ${local} is this plan</p>`)).toBe('The plan is this plan')
    expect(htmlOf(`<p>${local} plan first</p>`)).toBe('plan first')
    expect(htmlOf(`<p>last plan ${local}</p>`)).toBe('last plan')
    expect(
      htmlOf(`<p>One ${local} ${unloaded('plan')} ${unloaded('sketch')} ${local} two</p>`)
    ).toBe('One plan sketch two')
  })

  it('has its name looked for in every kind of block', () => {
    const local = picture('blob:x', 'plan.png')
    const body = `<h2>Title ${local}</h2><ul><li>Item ${local}</li></ul><blockquote><p>Quote ${local}</p></blockquote><table><tbody><tr><td>Cell ${local}</td></tr></tbody></table>`
    expect(htmlOf(`${body}<pre><code>code</code></pre>`)).not.toContain('plan')
    expect(htmlOf(body.replaceAll(local, unloaded('plan.png'))).match(/plan\.png/g)).toHaveLength(4)
  })
})

describe('a picture that is not of the message', () => {
  it.each([
    ['of a button', `<button><img src="${WEB}" alt="hidden"></button>`],
    ['of a drawn button', `<span role="button"><img src="${WEB}" alt="hidden"></span>`],
    ['beside a link', `<img src="${WEB}" alt="hidden">`],
    ['of a button inside a drawn one', `<span role="button">${picture(WEB, 'hidden')}</span>`]
  ])('stays behind: one %s', (_, part) => {
    expect(htmlOf(`<p>Before ${part} after</p>`)).toBe('Before after')
  })

  it.each([
    ['that is hidden', picture(WEB, 'hidden', 'hidden')],
    ['that is inert', picture(WEB, 'hidden', 'inert')],
    ['that is not drawn', picture(WEB, 'hidden', 'style="display:none"')],
    ['that is drawn invisibly', picture(WEB, 'hidden', 'style="visibility:hidden"')],
    ['that readers of the page do not meet', picture(WEB, 'hidden', 'aria-hidden="true"')],
    ['that cannot be selected', picture(WEB, 'hidden', 'class="select-none"')],
    ['whose style forbids selecting it', picture(WEB, 'hidden', 'style="user-select:none"')],
    ['that is a label of the app', picture(WEB, 'hidden', 'data-native-chat-find-skip')],
    ['that is a secret', picture(WEB, 'hidden', Object.keys(NATIVE_CHAT_SECRET_PROPS).join(' '))],
    ['in a secret', `<span data-native-chat-secret>${picture(WEB, 'hidden')}</span>`],
    ['in a hidden part', `<span hidden>${picture(WEB, 'hidden')}</span>`]
  ])('stays behind although it is marked: one %s', (_, part) => {
    expect(htmlOf(`<p>Before ${part} after</p>`)).toBe('Before after')
  })

  it('takes no address from a picture hidden in its button', () => {
    const part = `<button data-native-chat-image-alt="A chart"><img hidden src="${WEB}" alt=""><span>A chart</span></button>`
    expect(htmlOf(`<p>See ${part} here</p>`)).toBe('See A chart here')
  })
})

it('leaves a selection of nothing but a picture to the browser', () => {
  const root = mountChat(reply(`<p>${picture(WEB, 'A chart')}</p>`))
  expect(readRichChatSelection(selectAllOf(root), root)).toBeNull()
})

it('leaves a box for a picture to the browser outside the prose of the chat', () => {
  const root = mountChat(
    `<div data-markdown-variant="compact"><p>${unloaded('A plan').replaceAll('button', 'span')}</p></div>`
  )
  expect(readRichChatSelection(selectAllOf(root), root)).toBeNull()
})
