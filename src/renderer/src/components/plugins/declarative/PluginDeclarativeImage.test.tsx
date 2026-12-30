// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { PluginDeclarativeHostServicesContext } from './plugin-declarative-assets'
import { PluginDeclarativeImage } from './PluginDeclarativeImage'

afterEach(cleanup)

it('shows its small placeholder when a file with a readable header turns out broken', async () => {
  // A very tall picture, going by its header.
  const header = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
  const size = [0, 0, 0, 100, 0, 0, 15, 160, 8, 6, 0, 0, 0]
  const url = `data:image/png;base64,${btoa(String.fromCharCode(...header, ...size))}`
  await act(async () => {
    render(
      <PluginDeclarativeHostServicesContext value={{ loadImage: async () => url }}>
        <PluginDeclarativeImage src="images/tall.png" alt="Tower" />
      </PluginDeclarativeHostServicesContext>
    )
  })
  const picture = document.querySelector('img')!
  expect(picture.parentElement?.style.aspectRatio).toBe('0.025 / 1')
  fireEvent.error(picture)
  expect(document.querySelector('img')).toBeNull()
  expect(screen.getByRole('img', { name: 'Tower' }).className).toContain('aspect-video')
})
