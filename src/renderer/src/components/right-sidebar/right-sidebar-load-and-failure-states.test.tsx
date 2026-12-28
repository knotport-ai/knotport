// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { FileExplorerTreeStatus } from './file-explorer/tree/FileExplorerTreeStatus'
import { CommitScopeFilesStatus } from './source-control/panel/commit-scope-files-status'
import { GitHistoryCommitFiles } from './source-control/sync/git-history-commit-files'
import { PortScanErrorCard } from './ports/PortScanErrorCard'
import { AiVaultLoadErrorState } from './ai-vault/panel/AiVaultLoadErrorState'
import { CompareUnavailable } from './source-control/sync/compare-summary'
import { SourceControlBranchContextRow } from './source-control/panel/branch-context-row'
import { TooltipProvider } from '@/components/ui/tooltip'
import { i18n } from '@/i18n/i18n'

describe('Right sidebar empty, loading, and failure states', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows skeleton then sanitized failure with Try again in FileExplorerTreeStatus', () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <FileExplorerTreeStatus isLoading error={null} isEmpty={false} onRetry={onRetry} />
    )
    expect(screen.getByRole('status', { name: 'Loading files' })).toBeTruthy()

    rerender(
      <FileExplorerTreeStatus
        isLoading={false}
        error="EACCES: permission denied, scandir /private/root"
        isEmpty={false}
        onRetry={onRetry}
      />
    )
    expect(screen.queryByText(/scandir \/private\/root/)).toBeNull()
    expect(screen.getByText('You don’t have access to files')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders skeleton then sanitized error with Try again in CommitScopeFilesStatus and GitHistoryCommitFiles', () => {
    const onRetryScope = vi.fn()
    const { rerender } = render(
      <CommitScopeFilesStatus
        files={{ commitId: 'abc123', status: 'loading' }}
        onRetry={onRetryScope}
      />
    )
    expect(screen.getByRole('status', { name: 'Loading files…' })).toBeTruthy()

    rerender(
      <CommitScopeFilesStatus
        files={{ commitId: 'abc123', status: 'error', error: 'fatal: bad object abc123' }}
        onRetry={onRetryScope}
      />
    )
    expect(screen.getByText('Couldn’t load files')).toBeTruthy()
    expect(screen.queryByText(/fatal: bad object/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetryScope).toHaveBeenCalledTimes(1)

    cleanup()
    const onRetryHistory = vi.fn()
    render(
      <GitHistoryCommitFiles
        state={{ status: 'error', error: 'git show failed raw stderr' }}
        onOpenFile={() => undefined}
        onRetry={onRetryHistory}
      />
    )
    expect(screen.getByText('Couldn’t load files')).toBeTruthy()
    expect(screen.queryByText(/git show failed raw stderr/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetryHistory).toHaveBeenCalledTimes(1)
  })

  it('renders sanitized PortScanErrorCard and AiVaultLoadErrorState with working Try again', () => {
    const onRetryPorts = vi.fn()
    const onRetryVault = vi.fn()
    render(
      <div>
        <PortScanErrorCard
          hostLabel="dev-box"
          reason="lsof exited with code 1"
          refreshing={false}
          onRetry={onRetryPorts}
        />
        <AiVaultLoadErrorState
          error="SQLITE_CORRUPT raw page 42"
          hasSessions={false}
          loading={false}
          onRetry={onRetryVault}
        />
      </div>
    )
    expect(screen.getByText('Couldn’t scan ports on dev-box')).toBeTruthy()
    expect(screen.getByText('Couldn’t load sessions')).toBeTruthy()
    expect(screen.getByText('Your saved sessions were not changed.')).toBeTruthy()
    expect(screen.queryByText(/lsof exited|SQLITE_CORRUPT/)).toBeNull()
    const retryButtons = screen.getAllByRole('button', { name: 'Try again' })
    expect(retryButtons).toHaveLength(2)
    fireEvent.click(retryButtons[0]!)
    fireEvent.click(retryButtons[1]!)
    expect(onRetryPorts).toHaveBeenCalledTimes(1)
    expect(onRetryVault).toHaveBeenCalledTimes(1)

    cleanup()
    const onRetrySshFailure = vi.fn()
    render(
      <PortScanErrorCard
        hostLabel="ssh-box"
        reason="runtime not connected token=sk-reviewfake0123456789abcdefXYZ"
        refreshing={false}
        onRetry={onRetrySshFailure}
      />
    )
    expect(screen.getByText('Couldn’t scan ports on ssh-box')).toBeTruthy()
    expect(screen.queryByText(/runtime not connected|sk-reviewfake/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetrySshFailure).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText(/runtime not connected/)).toBeTruthy()
    expect(screen.queryByText(/sk-reviewfake0123456789abcdefXYZ/)).toBeNull()

    cleanup()
    const onRetryUnsupported = vi.fn()
    render(
      <PortScanErrorCard
        hostLabel="ssh-box"
        reason="raw reason should never render"
        unsupportedCode="ssh-direct-host"
        refreshing={false}
        onRetry={onRetryUnsupported}
      />
    )
    expect(screen.getByText('Port scanning isn’t available on ssh-box')).toBeTruthy()
    expect(
      screen.getByText(
        'Port detection isn’t available for direct SSH hosts yet. Move this project to a Knotport server on this host to see its ports.'
      )
    ).toBeTruthy()
    expect(screen.queryByText(/raw reason/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('hides compare header status line while CompareUnavailable card is shown and never exposes raw errorMessage in header', () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <TooltipProvider>
        <SourceControlBranchContextRow
          summary={{
            baseRef: 'main',
            baseOid: null,
            compareRef: 'orphan-feature',
            headOid: 'abc',
            mergeBase: null,
            changedFiles: 0,
            status: 'no-merge-base',
            errorMessage: 'This branch and main do not share a merge base, so compare is off.'
          }}
          compareBaseRef="main"
          hideCompareUnavailableStatus
          onRetry={onRetry}
        />
      </TooltipProvider>
    )
    expect(screen.queryByText(/do not share a merge base|No common history/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    rerender(
      <TooltipProvider>
        <SourceControlBranchContextRow
          summary={{
            baseRef: 'main',
            baseOid: null,
            compareRef: 'orphan-feature',
            headOid: 'abc',
            mergeBase: null,
            changedFiles: 0,
            status: 'no-merge-base',
            errorMessage: 'raw git message sk-reviewfake0123456789abcdefXYZ'
          }}
          compareBaseRef="main"
          hideCompareUnavailableStatus={false}
          onRetry={onRetry}
        />
      </TooltipProvider>
    )
    expect(screen.getByText('No common history with main')).toBeTruthy()
    expect(screen.queryByText(/sk-reviewfake|raw git message/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    rerender(
      <TooltipProvider>
        <SourceControlBranchContextRow
          summary={{
            baseRef: 'main',
            baseOid: null,
            compareRef: 'feature',
            headOid: 'abc',
            mergeBase: null,
            changedFiles: 0,
            status: 'error',
            errorMessage: 'fatal: git crash sk-reviewfake0123456789abcdefXYZ'
          }}
          compareBaseRef="main"
          hideCompareUnavailableStatus={false}
          onRetry={onRetry}
        />
      </TooltipProvider>
    )
    expect(screen.getByText('Branch compare unavailable')).toBeTruthy()
    expect(screen.queryByText(/fatal: git crash|sk-reviewfake/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('renders CompareUnavailable with Change Base Ref only for non-error statuses and both actions for errors', () => {
    const onChangeBaseRef = vi.fn()
    const onRetry = vi.fn()
    const { rerender } = render(
      <CompareUnavailable
        summary={{
          baseRef: 'origin/main',
          baseOid: null,
          compareRef: 'HEAD',
          headOid: 'abc',
          mergeBase: null,
          changedFiles: 0,
          status: 'no-merge-base'
        }}
        onChangeBaseRef={onChangeBaseRef}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('No common history with origin/main')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change Base Ref' }))
    expect(onChangeBaseRef).toHaveBeenCalledTimes(1)

    rerender(
      <CompareUnavailable
        summary={{
          baseRef: 'origin/missing',
          baseOid: null,
          compareRef: 'HEAD',
          headOid: 'abc',
          mergeBase: null,
          changedFiles: 0,
          status: 'invalid-base'
        }}
        onChangeBaseRef={onChangeBaseRef}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('Base ref origin/missing wasn’t found')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    rerender(
      <CompareUnavailable
        summary={{
          baseRef: 'origin/main',
          baseOid: null,
          compareRef: 'HEAD',
          headOid: 'abc',
          mergeBase: null,
          changedFiles: 0,
          status: 'error',
          errorMessage: 'fatal: git diff failed'
        }}
        onChangeBaseRef={onChangeBaseRef}
        onRetry={onRetry}
      />
    )
    expect(screen.getByText('Couldn’t compare with origin/main')).toBeTruthy()
    expect(screen.queryByText(/fatal: git diff failed/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change Base Ref' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onChangeBaseRef).toHaveBeenCalledTimes(2)
  })

  it('uses lowercase mid-sentence fallback host labels in English and capitalizes sentence-initial Turkish fallbacks without changing host ids', async () => {
    const prevLang = i18n.language
    try {
      const { rerender } = render(
        <PortScanErrorCard
          hostLabel="this computer"
          hostLabelIsFallback
          reason="lsof failed"
          refreshing={false}
          onRetry={() => undefined}
        />
      )
      expect(screen.getByText('Couldn’t scan ports on this computer')).toBeTruthy()

      await i18n.changeLanguage('tr')
      rerender(
        <PortScanErrorCard
          hostLabel="bu bilgisayar"
          hostLabelIsFallback
          reason="lsof failed"
          refreshing={false}
          onRetry={() => undefined}
        />
      )
      expect(screen.getByText('Bu bilgisayar üzerindeki portlar taranamadı')).toBeTruthy()

      rerender(
        <PortScanErrorCard
          hostLabel="dev-box"
          hostLabelIsFallback={false}
          reason="lsof failed"
          refreshing={false}
          onRetry={() => undefined}
        />
      )
      expect(screen.getByText('dev-box üzerindeki portlar taranamadı')).toBeTruthy()
    } finally {
      await i18n.changeLanguage(prevLang)
    }
  })
})
