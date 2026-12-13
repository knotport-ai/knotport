// People rows on their own, for the face rule: a face moves only while the pointer is on its row.
// `underPointer` puts the pointer on the first row and waits for its face to move.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW, fixtureContacts } from '../../component-fixtures/fixture-people'
import { PersonSidebarRow } from './PersonSidebarRow'

const CONTACTS = fixtureContacts(4)

function Rows(): React.JSX.Element {
  return (
    <div className="flex flex-col bg-worktree-sidebar p-1 text-worktree-sidebar-foreground">
      {CONTACTS.map((contact) => (
        <PersonSidebarRow key={contact.id} contact={contact} now={FIXTURE_NOW} onOpen={() => {}} />
      ))}
    </div>
  )
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export const still = defineFixture({ width: 260, render: () => <Rows /> })

export const underPointer = defineFixture({
  width: 260,
  render: () => <Rows />,
  interact: async (frame) => {
    const row = frame.querySelector('[data-person-row]')!
    row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    for (let tries = 0; tries < 80 && !frame.querySelector('img[src^="blob:"]'); tries += 1) {
      await pause(100)
    }
    await pause(1500)
  }
})
