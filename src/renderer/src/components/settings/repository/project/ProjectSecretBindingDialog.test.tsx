// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ProjectSecretBindingDialog } from './ProjectSecretBindingDialog'

afterEach(cleanup)

it('shows a whole segment for whichever source is picked', () => {
  render(
    <ProjectSecretBindingDialog
      open
      mode="create"
      projectId="project-1"
      hostLabel="This Mac"
      hasExistingBinding={false}
      onOpenChange={() => {}}
      onSave={async () => {}}
      onRequestProviderSetup={() => {}}
    />
  )
  for (const name of ['AWS Secrets Manager', '1Password', 'Value']) {
    const source = screen.getByRole('radio', { name })
    fireEvent.click(source)
    expect(source.getAttribute('aria-checked')).toBe('true')
    expect([...source.classList].filter((each) => each.includes('rounded'))).toEqual(['rounded-sm'])
    // Pressing the picked source again keeps it.
    fireEvent.click(source)
    expect(source.getAttribute('aria-checked')).toBe('true')
  }
})
