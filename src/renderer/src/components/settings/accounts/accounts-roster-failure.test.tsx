// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AccountsRosterFailure } from './accounts-roster-failure'

afterEach(cleanup)

describe('AccountsRosterFailure', () => {
  it('is announced once when both providers’ lists are unknown, and shown on both', () => {
    render(
      <>
        <AccountsRosterFailure retry={{ busy: false, onClick: () => {} }} />
        <AccountsRosterFailure retry={null} />
      </>
    )

    expect(screen.getAllByText('Couldn’t load accounts')).toHaveLength(2)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toContain('Couldn’t load accounts')
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  })
})
