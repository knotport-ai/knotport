import { useState } from 'react'
import * as Y from 'yjs'
import { defineFixture, type ComponentFixture } from '../../../component-fixtures/component-fixture'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { CollaborationDocumentComment } from '../../../../../shared/conversations/collaboration-document-wire'
import type { UiLanguage } from '../../../../../shared/i18n/ui-language'
import { DocumentComments } from './DocumentComments'
import { useDocumentComments } from './use-document-comments'

/** The event the spec sends with `hold` to hold the next posts, then `refuse` to refuse them. */
const POSTS_EVENT = 'fixture-comment-posts'
const TARGET = {
  spaceId: '4f6c2a1e-8d3b-4c5a-9e7f-1a2b3c4d5e6f',
  documentId: '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e'
}
const REFUSED = { ok: false, error: { code: 'unavailable', status: 503 } } as const

/** Comments already on the doc, newest first, as the list shows them. */
const EARLIER_COMMENTS: CollaborationDocumentComment[] = [
  {
    commentId: '9c4e1b2a-3d5f-4a6b-8c7d-1e2f3a4b5c6d',
    authorAccountId: null,
    authorDisplayName: 'Mina Okafor',
    body: 'The second section repeats the first. Could we fold them together?',
    anchor: null,
    createdAt: '2026-12-08T14:40:00.000Z'
  },
  {
    commentId: '5b6c7d8e-9f0a-4b1c-9d2e-3f4a5b6c7d8e',
    authorAccountId: null,
    authorDisplayName: 'Jonas Weber',
    body: 'Added the two open questions at the end.',
    anchor: null,
    createdAt: '2026-12-08T14:05:00.000Z'
  },
  {
    commentId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    authorAccountId: null,
    authorDisplayName: 'Lena Park',
    body: 'Ready for a read once the dates are in.',
    anchor: null,
    createdAt: '2026-12-08T13:30:00.000Z'
  }
]

/** A doc with the given comments, whose posts go through unless the spec holds and refuses them. */
function stubDocuments(earlier: readonly CollaborationDocumentComment[]): void {
  let holding = false
  const held: ((refused: typeof REFUSED) => void)[] = []
  window.addEventListener(POSTS_EVENT, (event) => {
    const step = event instanceof CustomEvent ? event.detail : null
    holding = step === 'hold'
    if (step === 'refuse') {
      held.splice(0).forEach((answer) => answer(REFUSED))
    }
  })
  const collaboration = window.api.collaboration
  if (!collaboration) {
    throw new Error('The fixture page has no collaboration API to stub')
  }
  Reflect.set(window.api, 'collaboration', {
    ...collaboration,
    documents: {
      ...collaboration.documents,
      comments: async () => ({ ok: true, value: { items: [...earlier], nextCursor: null } }),
      addComment: ({ body }: { body: string }) =>
        holding
          ? new Promise((answer) => held.push(answer))
          : Promise.resolve({
              ok: true,
              value: {
                commentId: '2d1e0f9a-8b7c-4d6e-9f5a-4b3c2d1e0f9a',
                authorAccountId: null,
                authorDisplayName: 'Sam Rivera',
                body,
                anchor: null,
                createdAt: '2026-12-08T15:00:00.000Z'
              }
            }),
      subscribe: () => () => {}
    }
  })
}

/** The documents API that `stubDocuments` put in place. */
function stubbedDocuments(): NonNullable<typeof window.api.collaboration>['documents'] {
  const documents = window.api.collaboration?.documents
  if (!documents) {
    throw new Error('The fixture page has no documents API')
  }
  return documents
}

/** The comments column beside a doc, as the shared document screen places it. */
function CommentsColumn(): React.JSX.Element {
  const [text] = useState(() => new Y.Doc().getText('markdown'))
  const [api] = useState(stubbedDocuments)
  const comments = useDocumentComments({
    api,
    account: 'acct_fixture_reader',
    target: TARGET
  })
  return (
    <div className="compact-type-scale @container flex flex-col text-settings-body">
      <aside data-page="" className="w-72 shrink-0 border-t border-settings-divider">
        <DocumentComments comments={comments} canComment text={text} reveal={() => {}} />
      </aside>
      <p data-below="" className="text-xs">
        The line below
      </p>
    </div>
  )
}

const commentsColumnIn = (
  uiLanguage: UiLanguage,
  earlier: readonly CollaborationDocumentComment[] = []
): ComponentFixture =>
  defineFixture({
    width: 760,
    setup: () => {
      stubDocuments(earlier)
      useAppStore.setState(({ settings }) => ({
        settings: settings && { ...settings, uiLanguage }
      }))
    },
    interact: async () => {
      await i18n.changeLanguage(await loadRendererUiLanguage(uiLanguage))
    },
    render: () => <CommentsColumn />
  })

export const noComments = commentsColumnIn('en')
/** German and Russian say a refused post at the greatest lengths beside Comment. */
export const noCommentsGerman = commentsColumnIn('de')
export const noCommentsRussian = commentsColumnIn('ru')
export const threeComments = commentsColumnIn('en', EARLIER_COMMENTS)
export const threeCommentsGerman = commentsColumnIn('de', EARLIER_COMMENTS)
export const threeCommentsRussian = commentsColumnIn('ru', EARLIER_COMMENTS)
