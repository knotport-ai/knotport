// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { BotPanelHeader } from './BotPanelHeader'
import { NeedRow } from './BotNeedRow'

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('leaves the Needs you count to navigation and uses the shared Needs you glyph on the ask', () => {
  const bot = makeTestBot()
  vi.stubGlobal('api', { runtime: { call: () => new Promise(() => {}) } })
  useAppStore.setState({
    folderWorkspaces: [makeFolderWorkspace({ id: bot.folderWorkspaceId })]
  })
  const picture = {
    uploaded: false,
    upload: async () => false,
    useFace: () => {},
    saveFaceSeed: async () => false,
    shuffle: () => {},
    undo: () => {}
  }
  const panel = (needsYou: number) => (
    <TooltipProvider>
      <BotPanelHeader bot={bot} picture={picture} needsYou={needsYou} />
      <NeedRow kind="question" title="Choose the layout" detail="Waiting for you" action={null} />
      <NeedRow kind="approval" title="Approve the change" detail="Waiting for you" action={null} />
    </TooltipProvider>
  )
  const { rerender } = render(panel(1))
  const pictureButton = screen.getByRole('button', { name: 'Edit bot picture' })
  const avatarContent = () => [...pictureButton.children].map((child) => child.tagName)
  expect(avatarContent()).toEqual(['SPAN', 'SPAN'])
  expect(screen.queryByText('1 needs you')).toBeNull()
  expect(
    screen
      .getByText('Choose the layout')
      .closest('[role="listitem"]')
      ?.querySelector('svg[data-bot-item-status="needs_you"][aria-hidden="true"]')
  ).toBeTruthy()
  expect(
    screen
      .getByText('Approve the change')
      .closest('[role="listitem"]')
      ?.querySelector('svg.lucide-shield')
  ).toBeTruthy()

  rerender(panel(0))
  expect(avatarContent()).toEqual(['SPAN', 'SPAN'])
  expect(screen.getByText('Idle')).toBeTruthy()

  act(() => useAppStore.setState({ folderWorkspaces: [] }))
  rerender(panel(1))
  expect(avatarContent()).toEqual(['SPAN', 'SPAN'])
  expect(screen.queryByText('1 needs you')).toBeNull()
})
