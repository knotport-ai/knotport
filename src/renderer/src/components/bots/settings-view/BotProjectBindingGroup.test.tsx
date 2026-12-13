// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { Project } from '../../../../../shared/project/project-types'
import { BotProjectBindingGroup } from './BotProjectBindingGroup'

const makeProject = (
  overrides: Partial<Project> & Pick<Project, 'id' | 'displayName'>
): Project => ({
  badgeColor: '#737373',
  sourceRepoIds: [],
  createdAt: 1,
  updatedAt: 1,
  ...overrides
})

const makeBot = (overrides: Partial<Bot> = {}): Bot => ({
  id: 'bot-1',
  name: 'Release bot',
  hostId: 'local',
  folder: 'release-bot',
  folderWorkspaceId: 'fw-release-bot',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides
})

const projects: Project[] = [
  makeProject({
    id: 'proj-knotport',
    displayName: 'Knotport',
    config: {
      secretDeclarations: [
        {
          name: 'NPM_TOKEN',
          description: 'Publishes release packages.'
        }
      ]
    }
  }),
  makeProject({
    id: 'proj-docs',
    displayName: 'Documentation'
  })
]

beforeEach(() => {
  useAppStore.setState({ projects })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ projects: [] })
})

describe('BotProjectBindingGroup', () => {
  it('stacks the project select cleanly below title and detail in narrow containers instead of squeezing horizontally with fixed w-48', () => {
    const update = vi.fn(async () => null)
    const { container } = render(<BotProjectBindingGroup bot={makeBot()} update={update} />)

    const row = container.querySelector('[data-inset-row]')
    expect(row).toBeTruthy()
    expect(row?.className).toContain('flex-wrap')
    expect(row?.className).toContain('@[420px]/inset-group:flex-nowrap')

    const fieldset = row?.querySelector('fieldset')
    expect(fieldset?.className).toContain('basis-full')
    expect(fieldset?.className).toContain('@[420px]/inset-group:basis-auto')
    expect(fieldset?.className).toContain('pl-6.5')
    expect(fieldset?.className).toContain('@[420px]/inset-group:pl-0')

    const trigger = screen.getByRole('combobox', { name: 'Bound project' })
    const triggerClasses = trigger.className.split(/\s+/)
    expect(triggerClasses).toContain('w-full')
    expect(triggerClasses).toContain('@[420px]/inset-group:w-48')
    expect(triggerClasses).not.toContain('w-48')
    expect(trigger.textContent).toContain('None (standalone)')
  })

  it('binds a project and resets back to standalone while clearing secret grants', () => {
    const update = vi.fn(async () => null)
    const { rerender } = render(<BotProjectBindingGroup bot={makeBot()} update={update} />)

    const trigger = screen.getByRole('combobox', { name: 'Bound project' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('option', { name: 'Knotport' }))
    expect(update).toHaveBeenCalledWith({ projectId: 'proj-knotport', projectSecretGrants: [] })

    update.mockClear()
    rerender(
      <BotProjectBindingGroup
        bot={makeBot({ projectId: 'proj-knotport', projectSecretGrants: ['NPM_TOKEN'] })}
        update={update}
      />
    )

    const boundTrigger = screen.getByRole('combobox', { name: 'Bound project' })
    expect(boundTrigger.textContent).toContain('Knotport')

    const secretDetail = screen.getByText('Publishes release packages.')
    expect(secretDetail.className).toContain('break-words')

    fireEvent.click(screen.getByRole('switch', { name: 'NPM_TOKEN' }))
    expect(update).toHaveBeenCalledWith({ projectSecretGrants: [] })

    update.mockClear()
    fireEvent.click(boundTrigger)
    fireEvent.click(screen.getByRole('option', { name: 'None (standalone)' }))
    expect(update).toHaveBeenCalledWith({ projectId: null, projectSecretGrants: [] })
  })
})
