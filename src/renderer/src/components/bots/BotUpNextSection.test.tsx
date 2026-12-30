// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixtureCos as cos } from '@/component-fixtures/fixture-bot-panel'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import { stampBotHostEntries } from '@/lib/bot-catalog-host-entry'
import * as hosts from '@/lib/bot-hosts'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { Suggestion } from '../../../../shared/bots/bot-look-around'
import { BotUpNextSection } from './BotUpNextSection'

const docs = makeTestBot({ id: 'docs', name: 'Docs' })
const own: Suggestion = {
  id: 's-1',
  title: 'Fix the dead link',
  why: 'It is on the front page.',
  ask: 'Fix it.',
  revision: 'rev-1',
  createdAt: 1
}
const handed: Suggestion = {
  ...own,
  id: 's-2',
  title: 'Write the guide',
  ask: 'Write it.',
  assigneeBotId: 'docs'
}

beforeEach(() => {
  vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({ ask: '', started: { itemUid: null } })
  vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  vi.spyOn(catalog, 'useBots').mockReturnValue([cos, docs])
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const show = (...items: Suggestion[]) =>
  render(
    <TooltipProvider>
      <BotUpNextSection bot={cos} upNext={{ state: { running: false, seenAt: 1 }, items }} />
    </TooltipProvider>
  )
const starts = (): HTMLElement[] => screen.getAllByRole('button', { name: /^Start, / })

it('says which bot starts on one, in the row where it is another and on Start always', () => {
  show(own, handed)
  expect(starts().map((button) => button.getAttribute('aria-label'))).toEqual([
    `Start, Fix the dead link, ${cos.name} starts on it`,
    'Start, Write the guide, Docs starts on it'
  ])
  expect(starts().map((button) => button.textContent)).toEqual(['Start', 'Start'])
  expect(screen.getAllByText(/starts on it$/).map((line) => line.textContent)).toEqual([
    'Docs starts on it'
  ])
})

it('says what Start sends before it is sent, to a pointer and to a screen reader', async () => {
  show(handed)
  expect(starts()[0]!.getAttribute('aria-describedby')).toBe(
    screen.getByText('Will do: Write it.').id
  )
  fireEvent.pointerEnter(screen.getByText('Write the guide').closest('button')!, {
    pointerType: 'mouse'
  })
  await waitFor(() => expect(screen.getAllByText('Will do: Write it.')).toHaveLength(2))
})

it('starts just what it shows, by the bot it names', () => {
  show(own, handed)
  fireEvent.click(starts()[1]!)
  expect(hosts.callBotRpc).toHaveBeenCalledWith(cos, 'bots.suggestions.start', {
    botId: cos.id,
    suggestionId: 's-2',
    executorBotId: 'docs',
    workKind: null,
    revision: 'rev-1'
  })
})

it('never names its own bot for one whose bot is gone', () => {
  vi.mocked(catalog.useBots).mockReturnValue([cos])
  show(handed)
  expect(screen.getByText('Deleted bot starts on it')).toBeTruthy()
  // The same id on another computer is another bot.
  vi.mocked(catalog.useBots).mockReturnValue([cos, ...stampBotHostEntries('runtime:m4', [docs])])
  cleanup()
  show(handed)
  expect(screen.getByText('Deleted bot starts on it')).toBeTruthy()
})
