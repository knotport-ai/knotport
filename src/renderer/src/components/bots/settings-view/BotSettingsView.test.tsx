// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SettingsHeader } from '../../settings/navigation/SettingsHeader'
import { SettingsSection } from '../../settings/section-layout/SettingsSection'
import { empty as bot } from '../bot-connectors-host-fixture'
import {
  botConnectorRowKey,
  openBotConnectorPage,
  useBotConnectorPage
} from '../bot-connector-page'
import { BotConnectorPageRow } from '../BotConnectorPageRow'
import { BotSettingsView } from './BotSettingsView'
import { setBotSettingsPlace, type BotSettingsPage } from './bot-settings-place'

vi.mock('../../settings/bots/use-bot-home-file', () => ({ useBotHome: () => null }))
vi.mock('./BotComputerPage', () => ({ useBotComputerName: () => 'Computer' }))
vi.mock('./BotSettingsRoot', () => ({ BotSettingsRoot: () => null }))
vi.mock('./BotSettingsSubpage', () => ({
  BotSettingsSubpage: ({ settingsPage }: { settingsPage: boolean }) => {
    const page = useBotConnectorPage(bot, [{ key: 'google' }], [])
    return settingsPage ? (
      <BotConnectorPageRow
        rowKey={botConnectorRowKey(bot, 'google')}
        page={page}
        name="Google"
        icon={null}
        description="Studio inbox"
        status={null}
      >
        <span>Account details</span>
      </BotConnectorPageRow>
    ) : null
  }
}))

afterEach(() => {
  cleanup()
  setBotSettingsPlace('page', null)
  openBotConnectorPage(null)
})

const pages: [BotSettingsPage, string][] = [
  ['connectors', 'Connectors'],
  ['permissions', 'Permissions'],
  ['agent', 'Agent and model'],
  ['tools', 'Tools'],
  ['skills', 'Skills'],
  ['sharing', 'Sharing']
]

it.each(pages)('shows one title and only the bot parent on the %s page', async (page, title) => {
  setBotSettingsPlace('page', { botId: bot.id, page })
  const exit = vi.fn()
  const { container } = render(
    <>
      <SettingsHeader onClose={vi.fn()} />
      <SettingsSection id="bot" isActive title={bot.name} description={null} hideHeader>
        <BotSettingsView bot={bot} host="page" onExit={exit} onDeleted={vi.fn()} />
      </SettingsSection>
    </>
  )

  expect(screen.getAllByRole('heading')).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
  expect(screen.getAllByText(title)).toHaveLength(1)
  expect(screen.queryByText('Settings')).toBeNull()
  expect(container.querySelectorAll('[data-slot="breadcrumb-button"]')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: bot.name }))
  await waitFor(() => expect(screen.getByRole('heading', { name: bot.name })).toBeTruthy())
  expect(exit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Bots' }))
  expect(exit).toHaveBeenCalledOnce()
})

it('keeps host and close actions without a second back link on top-level settings', () => {
  const close = vi.fn()
  const { container } = render(
    <>
      <SettingsHeader hostPicker={<button>Local host</button>} onClose={close} />
      <SettingsSection id="appearance" isActive title="Appearance" description={null} />
    </>
  )
  expect(screen.getByRole('heading', { level: 1, name: 'Appearance' })).toBeTruthy()
  expect(container.querySelector('[data-slot="breadcrumb-button"]')).toBeNull()
  expect(screen.getByRole('button', { name: 'Local host' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
  expect(close).toHaveBeenCalledOnce()
})

it('keeps the single back link one level above the open connector', () => {
  setBotSettingsPlace('page', { botId: bot.id, page: 'connectors' })
  render(<BotSettingsView bot={bot} host="page" onExit={vi.fn()} onDeleted={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Google' }))
  expect(screen.getAllByRole('heading')).toHaveLength(1)
  expect(screen.getByRole('heading', { level: 1, name: 'Google' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: bot.name })).toBeNull()
  const parent = screen.getByRole('button', { name: 'Connectors' })
  expect(document.activeElement).toBe(parent)
  fireEvent.keyDown(parent, { key: 'Escape' })
  expect(screen.getByRole('heading', { level: 1, name: 'Connectors' })).toBeTruthy()
  expect(screen.getByRole('button', { name: bot.name })).toBeTruthy()
})
