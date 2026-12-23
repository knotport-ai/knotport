// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  readingReviewAttribute,
  setReadingReviewMode,
  useReadingReviewMode
} from './reading-review-mode'
import { ReadingReviewToggle } from './ReadingReviewToggle'

afterEach(() => {
  cleanup()
  act(() => setReadingReviewMode('reading'))
})

function Document(): React.JSX.Element {
  return <article data-review={readingReviewAttribute(useReadingReviewMode())} />
}

it('opens in Reading and marks every open document in Review', () => {
  const { container } = render(
    <>
      <ReadingReviewToggle />
      <Document />
      <Document />
    </>
  )
  const documents = [...container.querySelectorAll('article')]
  expect(documents.every((entry) => !entry.hasAttribute('data-review'))).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()

  fireEvent.click(screen.getByRole('radio', { name: 'Review' }))
  expect(documents.map((entry) => entry.dataset.review)).toEqual(['on', 'on'])
  expect(screen.getByRole('status').textContent).toBe('Possible clichés')

  fireEvent.click(screen.getByRole('radio', { name: 'Reading' }))
  expect(documents.every((entry) => !entry.hasAttribute('data-review'))).toBe(true)
})

it('never calls the marks AI detection', () => {
  setReadingReviewMode('review')
  const { container } = render(<ReadingReviewToggle />)
  expect(container.innerHTML).not.toMatch(/\bAI\b|detect/i)
})
