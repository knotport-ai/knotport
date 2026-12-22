// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import type { AccountUsage } from '../../../../../shared/connections/connection-views'
import { USAGE } from './connections-pane.test-fixture'
import {
  dialog,
  fakeHost,
  openAccount,
  pickFromMenu,
  renderConnections
} from './connections-page-test-harness'

let host = fakeHost()
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string, params?: Record<string, unknown>) =>
    host.call(target, method, params)
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

beforeEach(() => {
  host = fakeHost()
})
afterEach(cleanup)

const menu = (name: RegExp): Promise<HTMLElement> => screen.findByRole('button', { name })
const GITHUB_OF_PLANNER = /^Planner access to GitHub/
const repoField = (name: string): Promise<HTMLElement> =>
  screen.findByRole('textbox', { name: `Repositories ${name} may change without asking` })

/** The GitHub answer with one principal's access replaced. */
const withGitHub = (id: string, access: object): AccountUsage[] =>
  USAGE.map((entry) =>
    entry.connectorId === 'github'
      ? {
          ...entry,
          principals: entry.principals.map((principal) =>
            principal.id === id ? { ...principal, isDefault: false, ...access } : principal
          )
        }
      : entry
  )

describe('who uses an account', () => {
  it('saves a bot through the same setting its own panel uses', async () => {
    renderConnections()
    await openAccount('Google')
    await pickFromMenu(await menu(/^Planner access to Google Calendar/), /^Off/)
    await waitFor(() =>
      expect(host.calls('contextAdapters.setBotPermission')).toEqual([
        { botId: 'planner', connectorId: 'google_calendar', mode: 'off' }
      ])
    )
    expect(host.calls('mcpHub.clients.setGrant')).toEqual([])
  })

  it('saves an agent through the hub', async () => {
    renderConnections()
    await openAccount('Linear')
    await pickFromMenu(await menu(/^Codex access to Linear/), /^Read/)
    await waitFor(() =>
      expect(host.calls('mcpHub.clients.setGrant')).toEqual([
        { client: 'ext_codex', group: 'linear', mode: 'read' }
      ])
    )
  })

  it('shows the change at once and puts it back, with the reason, when the host refuses', async () => {
    let refuse: (reason: Error) => void = () => {}
    host = fakeHost({
      'contextAdapters.setBotPermission': () =>
        new Promise((_resolve, reject) => {
          refuse = reject
        })
    })
    renderConnections()
    await openAccount('Linear')
    await pickFromMenu(await menu(/^Release Bot access to Linear, Read/), /^Ask on write/)
    await menu(/^Release Bot access to Linear, Ask on write/)
    refuse(new Error('This bot is locked.'))
    await menu(/^Release Bot access to Linear, Read/)
    expect(toast.error).toHaveBeenCalledWith('This bot is locked.')
  })

  it('offers no access menu for a service the agent already has its own server for', async () => {
    renderConnections()
    await openAccount('GitHub')
    expect((await menu(/^Claude Code access to GitHub/)).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('Yielding to its own “github”')).toBeTruthy()
  })

  it('opens the attach dialog for an agent that is not attached', async () => {
    renderConnections()
    await openAccount('Linear')
    fireEvent.click(await screen.findByRole('button', { name: 'Attach Cursor' }))
    expect(await (await dialog()).findByText('~/.cursor/mcp.json')).toBeTruthy()
    expect(host.calls('mcpHub.clients.attach')).toEqual([{ agent: 'cursor', dryRun: true }])
  })
})

describe('GitHub repositories', () => {
  const saved = () => host.calls('contextAdapters.setBotPermission')

  it('saves nothing until Auto write has its first repository, then saves both together', async () => {
    renderConnections()
    await openAccount('GitHub')
    await pickFromMenu(await menu(GITHUB_OF_PLANNER), /^Auto write/)
    const field = await repoField('Planner')
    expect(saved()).toEqual([])
    expect(document.activeElement).toBe(field)
    expect(await menu(/^Planner access to GitHub, Ask on write/)).toBeTruthy()
    expect(screen.getByText(/needs at least one repository/)).toBeTruthy()

    fireEvent.change(field, { target: { value: 'Owner/Repo' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() =>
      expect(saved()).toEqual([
        {
          botId: 'planner',
          connectorId: 'github',
          mode: 'auto_write',
          allowedRepos: ['owner/repo']
        }
      ])
    )
  })

  it('shows focus by the caret and the fill around it, never a ring', async () => {
    renderConnections()
    await openAccount('GitHub')
    const field = await repoField('Release Bot')
    // Settings draws these two outside Tailwind's layers, so only an important class turns them off.
    expect(field.className).toContain('outline-none!')
    expect(field.className).toContain('shadow-none!')
    expect(field.parentElement?.className).toContain('focus-within:bg-accent/40')
  })

  it('refuses a name that is not a repository, where it was typed', async () => {
    renderConnections()
    await openAccount('GitHub')
    const field = await repoField('Release Bot')
    fireEvent.change(field, { target: { value: 'not a repository' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toBe('Use owner/name.')
    expect(saved()).toEqual([])
  })

  it('goes back to asking, once agreed, when the last repository is removed', async () => {
    host = fakeHost({
      'contextAdapters.listAccountUsage': {
        accounts: withGitHub('release', { allowedRepos: ['owner/repo'] })
      }
    })
    renderConnections()
    await openAccount('GitHub')
    fireEvent.keyDown(await repoField('Release Bot'), { key: 'Backspace' })
    const asked = await dialog()
    expect(asked.getByText('Release Bot goes back to Ask on write.')).toBeTruthy()
    expect(saved()).toEqual([])
    fireEvent.click(asked.getByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(saved()).toEqual([
        { botId: 'release', connectorId: 'github', mode: 'ask_on_write', allowedRepos: [] }
      ])
    )
  })

  it('limits a bot that could change every repository before there was a list', async () => {
    host = fakeHost({
      'contextAdapters.listAccountUsage': {
        accounts: withGitHub('release', { allRepos: true, allowedRepos: undefined })
      }
    })
    renderConnections()
    await openAccount('GitHub')
    const line = await screen.findByRole('listitem', { name: 'Release Bot, Auto write' })
    expect(within(line).getByText('All repositories (from before)')).toBeTruthy()
    fireEvent.click(within(line).getByRole('button', { name: 'Limit…' }))
    const field = await repoField('Release Bot')
    fireEvent.change(field, { target: { value: 'owner/repo' } })
    fireEvent.keyDown(field, { key: ',' })
    await waitFor(() =>
      expect(saved()).toEqual([
        {
          botId: 'release',
          connectorId: 'github',
          mode: 'auto_write',
          allowedRepos: ['owner/repo']
        }
      ])
    )
  })
})
