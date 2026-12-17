// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  KNOTPORT_NETWORK_MCP_TOOL_NAMES,
  RemoteMcpIntegrationCard
} from './RemoteMcpIntegrationCard'
import { resolveRemoteMcpEndpoint } from './remote-mcp-endpoint'

const writeClipboardTextMock = vi.fn()
const authStatusMock = vi.fn()

beforeEach(() => {
  writeClipboardTextMock.mockReset()
  writeClipboardTextMock.mockResolvedValue(undefined)
  authStatusMock.mockReset()
  authStatusMock.mockResolvedValue({
    activeProfileId: 'local-default',
    configured: false,
    state: 'unconfigured',
    persistence: 'none'
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      ui: {
        writeClipboardText: writeClipboardTextMock
      },
      knotportProfiles: {
        authStatus: authStatusMock
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('resolveRemoteMcpEndpoint', () => {
  it('defaults to https://api.knotport.com/mcp and falls back for invalid placeholder hosts', () => {
    expect(resolveRemoteMcpEndpoint(undefined)).toEqual({
      mcpUrl: 'https://api.knotport.com/mcp',
      wellKnownUrl: 'https://api.knotport.com/.well-known/oauth-protected-resource',
      isLocalDev: false
    })
    expect(resolveRemoteMcpEndpoint('https://login.cloud.knotport.invalid')).toEqual({
      mcpUrl: 'https://api.knotport.com/mcp',
      wellKnownUrl: 'https://api.knotport.com/.well-known/oauth-protected-resource',
      isLocalDev: false
    })
  })

  it('derives the local dev MCP endpoint when KNOTPORT_CLOUD_API_URL points to loopback', () => {
    expect(resolveRemoteMcpEndpoint('http://127.0.0.1:27081')).toEqual({
      mcpUrl: 'http://127.0.0.1:27081/mcp',
      wellKnownUrl: 'http://127.0.0.1:27081/.well-known/oauth-protected-resource',
      isLocalDev: true
    })
    expect(resolveRemoteMcpEndpoint('http://127.0.0.1:27081/mcp/')).toEqual({
      mcpUrl: 'http://127.0.0.1:27081/mcp',
      wellKnownUrl: 'http://127.0.0.1:27081/.well-known/oauth-protected-resource',
      isLocalDev: true
    })
  })
})

describe('RemoteMcpIntegrationCard', () => {
  it('renders the default Remote MCP URL and copies it with feedback', async () => {
    render(<RemoteMcpIntegrationCard />)

    expect(screen.getByTestId('remote-mcp-url').textContent).toBe('https://api.knotport.com/mcp')

    fireEvent.click(screen.getByRole('button', { name: 'Copy URL' }))

    await waitFor(() => {
      expect(writeClipboardTextMock).toHaveBeenCalledWith('https://api.knotport.com/mcp')
      expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    })
  })

  it('uses the active cloudApiBaseUrl from authStatus when local dev server is configured', async () => {
    authStatusMock.mockResolvedValue({
      activeProfileId: 'local-default',
      configured: true,
      state: 'local',
      persistence: 'none',
      cloudApiBaseUrl: 'http://127.0.0.1:27081'
    })

    render(<RemoteMcpIntegrationCard />)

    await waitFor(() => {
      expect(screen.getByTestId('remote-mcp-url').textContent).toBe('http://127.0.0.1:27081/mcp')
    })
    expect(screen.getByText('Local dev')).toBeTruthy()
  })

  it('renders OpenAI Dots and Claude setup instructions cleanly', async () => {
    render(<RemoteMcpIntegrationCard cloudApiBaseUrl="https://api.knotport.com" />)

    expect(
      screen.getByText(
        'Open ChatGPT Settings → Connectors and choose Custom MCP Connector (or OpenAI Dots).'
      )
    ).toBeTruthy()

    const claudeTab = screen.getByRole('tab', { name: 'Claude Web / Desktop' })
    fireEvent.mouseDown(claudeTab)
    fireEvent.click(claudeTab)

    await waitFor(() => {
      expect(
        screen.getByText('Open Claude Settings → Connectors and select Add custom connector.')
      ).toBeTruthy()
    })
  })

  it('lists all 5 exposed Knotport Network MCP tools', () => {
    render(<RemoteMcpIntegrationCard cloudApiBaseUrl="https://api.knotport.com" />)

    expect(KNOTPORT_NETWORK_MCP_TOOL_NAMES).toHaveLength(5)
    for (const toolName of [
      'knotport_whoami',
      'knotport_search_network',
      'knotport_inspect_resource',
      'knotport_publish_resource',
      'knotport_list_my_resources'
    ]) {
      expect(screen.getByText(toolName)).toBeTruthy()
    }
  })

  it('probes /.well-known/oauth-protected-resource and updates the status pill', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockRejectedValueOnce(new Error('network error'))

    render(
      <RemoteMcpIntegrationCard cloudApiBaseUrl="http://127.0.0.1:27081" fetchImpl={fetchMock} />
    )

    expect(screen.getByTestId('remote-mcp-status-pill').textContent).toContain('OAuth 2.1')

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:27081/.well-known/oauth-protected-resource',
        expect.objectContaining({ method: 'GET' })
      )
      expect(screen.getByTestId('remote-mcp-status-pill').textContent).toContain('Ready')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    await waitFor(() => {
      expect(screen.getByTestId('remote-mcp-status-pill').textContent).toContain('Unreachable')
    })
  })

  it('renders the renamed card title, native OpenAI Dot footer note, and does not render ALL-CAPS styling', () => {
    const { container } = render(
      <RemoteMcpIntegrationCard cloudApiBaseUrl="https://api.knotport.com" />
    )

    expect(screen.getByText('Remote MCP Server (ChatGPT / Claude)')).toBeTruthy()
    expect(container.querySelector('[data-integration-icon-badge="remote-mcp"]')).not.toBeNull()
    expect(screen.getByTestId('remote-mcp-native-bot-note').textContent).toContain(
      'Bots → + → Connect OpenAI Dot'
    )
    expect(container.querySelector('.uppercase')).toBeNull()
    const allowedAcronyms = new Set(['AI', 'MCP', 'URL'])
    const words = (container.textContent ?? '').match(/\b[A-Z]{2,}\b/g) ?? []
    for (const word of words) {
      expect(allowedAcronyms.has(word)).toBe(true)
    }
  })

  it('renders cleanly in embedded mode inside Advanced bridges without an outer SettingsGroup card', () => {
    const { container } = render(
      <RemoteMcpIntegrationCard cloudApiBaseUrl="https://api.knotport.com" embedded />
    )

    expect(container.querySelector('[data-settings-group]')).toBeNull()
    expect(screen.getByTestId('remote-mcp-url').parentElement?.classList.contains('border')).toBe(
      false
    )
    expect(screen.getByTestId('remote-mcp-status-pill').getAttribute('data-slot')).toBe(
      'status-badge'
    )
    expect(container.querySelector('[data-integration-icon-badge="remote-mcp"]')).not.toBeNull()
    expect(screen.getByText('Remote MCP Server (ChatGPT / Claude)')).toBeTruthy()
    expect(screen.getByTestId('remote-mcp-url').textContent).toBe('https://api.knotport.com/mcp')
  })
})
