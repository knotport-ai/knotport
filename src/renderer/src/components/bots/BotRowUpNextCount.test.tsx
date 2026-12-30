// @vitest-environment happy-dom
// Its own file: the counts are read once per host, and a test that never answers would hold that read.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { fixtureCos } from '@/component-fixtures/fixture-bot-panel'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { BotRow } from './BotRow'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

const bot: Bot = { ...fixtureCos, id: 'ada', name: 'Ada', folderWorkspaceId: 'fw-ada' }
const superagent: Bot = {
  ...bot,
  id: 'maple',
  name: 'Maple',
  folderWorkspaceId: 'fw-maple',
  chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
}

it('shows what briefings ask on the Superagent, and nothing on the bots that asked', async () => {
  Reflect.set(window, 'api', {
    runtime: {
      call: ({ method }: { method: string }) =>
        method === 'bots.upNext.unseen'
          ? Promise.resolve({
              ok: true,
              result: { unseen: { maple: 11 }, briefed: { maple: 11 } }
            })
          : new Promise(() => {})
    }
  })
  const home = vi.spyOn(catalog, 'openBotHomeTab').mockResolvedValue(true)
  vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
  const onOpen = vi.fn()
  render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        {[superagent, bot].map((entry) => (
          <BotRow
            key={entry.id}
            bot={entry}
            home={makeFolderWorkspace({ id: `fw-${entry.id}`, folderPath: `/bots/${entry.id}` })}
            isActive={false}
            onOpen={onOpen}
          />
        ))}
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  const count = await screen.findByRole('button', {
    name: '11 proposals to decide · click to see'
  })
  expect(screen.queryAllByRole('button', { name: /click to see/ })).toEqual([count])
  // Its briefings are in Home, not under Goals.
  fireEvent.click(count)
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(home).toHaveBeenCalledWith(superagent)
})
