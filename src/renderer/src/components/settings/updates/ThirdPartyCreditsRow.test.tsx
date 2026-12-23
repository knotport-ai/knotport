// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ThirdPartyCreditsRow } from './ThirdPartyCreditsRow'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('credits EcoGPT by name and opens the link its license asks for', () => {
  const openUrl = vi.fn()
  vi.stubGlobal('api', { shell: { openUrl } })
  render(<ThirdPartyCreditsRow />)
  expect(screen.getByText(/Slop Sans and Inter.*EcoGPT/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'EcoGPT' }))
  expect(openUrl).toHaveBeenCalledWith('https://ecogpt.com')
})
