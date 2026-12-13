// @vitest-environment happy-dom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { PublishResourceDialog } from '@/components/ucp/PublishResourceDialog'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { TreeNode } from '../tree/file-explorer-types'
import { FileExplorerRowContextMenu } from './file-explorer-row-context-menu'

afterEach(() => {
  cleanup()
})

function makeNode(path: string, name: string, isDirectory = false): TreeNode {
  return {
    path,
    relativePath: name,
    name,
    isDirectory,
    depth: 0
  }
}

function Harness({ node }: { node: TreeNode }): React.JSX.Element {
  const [shareNode, setShareNode] = useState<TreeNode | null>(null)
  return (
    <I18nProvider>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" data-testid="row-trigger">
            {node.name}
          </button>
        </ContextMenuTrigger>
        <FileExplorerRowContextMenu
          node={node}
          isExpanded={false}
          deleteShortcutLabel="Del"
          connectionId={null}
          runtimeDownloadContext={null}
          canOpenInKnotportBrowser={false}
          canCollapseFolderSubtree={false}
          targetDir="/workspace"
          targetDepth={0}
          selectionSize={1}
          onViewFile={vi.fn()}
          onCopyPaths={vi.fn()}
          onStartNew={vi.fn()}
          onStartRename={vi.fn()}
          onDuplicate={vi.fn()}
          onAddFolderAsProject={vi.fn()}
          canAddAsProject={false}
          onOpenInTerminal={vi.fn()}
          onRequestDelete={vi.fn()}
          onCollapseFolderSubtree={vi.fn()}
          onFindInFolder={vi.fn()}
          onShareToNetwork={setShareNode}
        />
      </ContextMenu>
      {shareNode ? (
        <PublishResourceDialog
          key={shareNode.path}
          open
          onOpenChange={(next) => {
            if (!next) {
              setShareNode(null)
            }
          }}
          ownerKind="account"
          ownerHandle="shu"
          initialLocalPath={shareNode.path}
          publishResource={vi.fn()}
        />
      ) : null}
    </I18nProvider>
  )
}

describe('FileExplorerRowContextMenu Share to Knotport Network', () => {
  it('opens pre-filled PublishResourceDialog with Store service type and private backing note for .sqlite files', () => {
    render(<Harness node={makeNode('/workspace/ceramic-store.sqlite', 'ceramic-store.sqlite')} />)

    fireEvent.contextMenu(screen.getByTestId('row-trigger'))
    const shareItem = screen.getByRole('menuitem', { name: /Share to Knotport Network/i })
    fireEvent.click(shareItem)

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect((screen.getByLabelText('Display title') as HTMLInputElement).value).toBe('Ceramic Store')
    expect((screen.getByLabelText('Resource slug') as HTMLInputElement).value).toBe('ceramic-store')
    expect(document.querySelector('[data-ucp-source-pill]')?.textContent).toContain('Store')
    expect(document.querySelector('[data-ucp-source-pill]')?.textContent).not.toMatch(/database/i)
    expect(document.querySelector('[data-private-backing-note]')?.textContent).toContain(
      'Local files stay private on your device'
    )
  })

  it('infers Page for .html files and Docs for .md files', () => {
    const { unmount } = render(
      <Harness node={makeNode('/workspace/landing.html', 'landing.html')} />
    )
    fireEvent.contextMenu(screen.getByTestId('row-trigger'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Share to Knotport Network/i }))
    expect(document.querySelector('[data-ucp-source-pill]')?.textContent).toContain('Page')
    expect((screen.getByLabelText('Resource slug') as HTMLInputElement).value).toBe('landing')
    unmount()

    render(<Harness node={makeNode('/workspace/catalog-notes.md', 'catalog-notes.md')} />)
    fireEvent.contextMenu(screen.getByTestId('row-trigger'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Share to Knotport Network/i }))
    expect(document.querySelector('[data-ucp-source-pill]')?.textContent).toContain('Docs')
    expect((screen.getByLabelText('Resource slug') as HTMLInputElement).value).toBe('catalog-notes')
  })
})
