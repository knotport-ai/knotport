// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import * as links from '@/lib/browser/navigation/app-http-link-open'
import { BotProposalReason } from './BotProposalReason'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const RUN = 'https://github.com/acme/api/actions/runs/49880344561'
const ISSUE = 'https://github.com/acme/api/issues/15'
const PULL = 'https://github.com/acme/api/pull/11'

/** The paragraph's words, and where each of its links goes. */
const read = (text: string): { words: string | null; hrefs: (string | null)[] } => {
  const { container } = render(<BotProposalReason bot={cos} text={text} quiet={false} />)
  const shown = {
    words: container.textContent,
    hrefs: [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
  }
  cleanup()
  return shown
}

it('reads links as short labels in the sentence, and opens the whole address', () => {
  const opened = vi.spyOn(links, 'openAppHttpLink').mockReturnValue('knotport-browser')
  render(
    <BotProposalReason bot={cos} text={`Broke in ${RUN}. See ${ISSUE}, ${PULL}`} quiet={false} />
  )
  const shown = screen.getAllByRole('link')
  expect(shown.map((link) => link.textContent)).toEqual([
    'api · run #49880344561\u00a0↗',
    'api#15\u00a0↗',
    'api PR #11\u00a0↗'
  ])
  expect(shown.map((link) => link.getAttribute('href'))).toEqual([RUN, ISSUE, PULL])
  // Words and marks around a link stay as they were written.
  expect(shown[0]?.parentElement?.textContent).toBe(
    'Broke in api · run #49880344561\u00a0↗. See api#15\u00a0↗, api PR #11\u00a0↗'
  )
  for (const link of shown) {
    expect(link.className).not.toMatch(/(^|\s)(border|bg-|px-|inline-flex)/)
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  }
  fireEvent.click(shown[1]!)
  expect(opened).toHaveBeenCalledWith(ISSUE, expect.anything())
})

it.each(['https://a:99999/x', 'https://[bad', 'https://?x', 'https://%zz/x'])(
  'leaves %s as the text it is, since nothing could open it',
  (address) => {
    const text = `Seen at ${address} twice, then ${ISSUE}`
    expect(read(text)).toEqual({
      words: `Seen at ${address} twice, then api#15\u00a0↗`,
      hrefs: [ISSUE]
    })
  }
)

it.each([
  [`${ISSUE};`, ISSUE, ';'],
  [`${ISSUE};;`, ISSUE, ';;'],
  [`${ISSUE}.;`, ISSUE, '.;'],
  [`${ISSUE};.`, ISSUE, ';.'],
  [`${ISSUE}\u3002Then retry`, ISSUE, '\u3002Then retry'],
  // Part of the address, not of the sentence.
  [`${ISSUE}?a=1;b=2;`, `${ISSUE}?a=1;b=2`, ';']
])('ends the link in %j where the address does', (text, href, rest) => {
  expect(read(`See ${text}`)).toEqual({ words: `See api#15\u00a0↗${rest}`, hrefs: [href] })
})

it('keeps a bracket that belongs to the address', () => {
  const page = 'https://docs.example.org/wiki/Relay_(network)'
  expect(read(`See ${page};`).hrefs).toEqual([page])
})

it('makes no link of a reason without one, or of another kind of address', () => {
  expect(read('It failed 6 of the last 20 runs.').hrefs).toEqual([])
  expect(read('').hrefs).toEqual([])
  expect(read('javascript:alert(1) data:text/html,x file:///etc/hosts').hrefs).toEqual([])
})
