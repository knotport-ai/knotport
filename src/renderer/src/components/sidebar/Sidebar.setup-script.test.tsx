// @vitest-environment happy-dom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { Repo } from '../../../../shared/repository/repo-types'
import Sidebar from './index'

vi.mock('@/components/bots/SidebarBotsSection', () => ({ SidebarBotsSection: () => null }))
vi.mock('@/components/bots/SidebarGroupsSection', () => ({ SidebarGroupsSection: () => null }))
vi.mock('@/components/people/SidebarPeopleSection', () => ({ SidebarPeopleSection: () => null }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('opens and refocuses the sidebar without suggesting or inspecting setup scripts', async () => {
  const check = vi.fn(async () => ({
    status: 'ok',
    hasHooks: false,
    hooks: null,
    mayNeedUpdate: false
  }))
  const inspectSetupScriptImports = vi.fn(async () => [])
  vi.stubGlobal('api', { ...window.api, hooks: { check, inspectSetupScriptImports } })

  const repo: Repo = {
    id: 'project',
    path: '/project',
    displayName: 'Project',
    kind: 'git',
    badgeColor: '#888',
    addedAt: 1
  }
  useAppStore.setState({
    sidebarOpen: true,
    repos: [repo],
    activeRepoId: repo.id,
    settings: getDefaultSettings('/home')
  })

  const { container } = render(<Sidebar />)
  expect(container.querySelector('[data-sidebar-open] [data-sidebar-content-rows]')).not.toBeNull()
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })

  expect(check).not.toHaveBeenCalled()
  expect(inspectSetupScriptImports).not.toHaveBeenCalled()
  expect(document.querySelector('[data-setup-script-prompt-layer]')).toBeNull()
})
