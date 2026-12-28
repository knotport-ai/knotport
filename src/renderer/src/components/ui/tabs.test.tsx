// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Tabs, TabsList, TabsTrigger } from './tabs'

afterEach(cleanup)

describe('TabsTrigger', () => {
  it('reserves the active weight for its words and leaves icons and counts alone', () => {
    render(
      <Tabs defaultValue="files">
        <TabsList size="header">
          <TabsTrigger value="files">
            <svg data-testid="icon" />
            Files
            <span data-testid="count">3</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    )
    const tab = screen.getByRole('tab', { name: 'Files 3' })
    const label = tab.querySelector<HTMLElement>('[data-slot="weight-stable-label"]')
    expect(label?.dataset.label).toBe('Files')
    expect(label?.style.getPropertyValue('--weight-reserve')).toBe('500')
    expect(screen.getByTestId('icon').parentElement).toBe(tab)
    expect(screen.getByTestId('count').parentElement).toBe(tab)
  })

  it('hands a slotted child through untouched', () => {
    render(
      <Tabs defaultValue="files">
        <TabsList>
          <TabsTrigger value="files" asChild>
            <button type="button">Files</button>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    )
    expect(screen.getByRole('tab', { name: 'Files' }).innerHTML).toBe('Files')
  })
})
