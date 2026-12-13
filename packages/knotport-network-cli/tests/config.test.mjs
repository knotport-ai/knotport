import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import {
  clearCredentials,
  DEFAULT_SERVER_URL,
  getCredentialsPath,
  loadAuth,
  readStoredCredentials,
  resolveServerUrl,
  saveCredentials
} from '../dist/index.js'

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'knotport-net-cfg-'))
}

describe('config & 0600 credential store', () => {
  it('saves credentials with strict 0600 permissions and loads them back', () => {
    const dir = makeTempDir()
    try {
      const savedPath = saveCredentials(
        {
          token: 'knp_live_exampleTokenValue1234567890',
          serverUrl: 'http://127.0.0.1:27081/',
          tokenId: 'pat_123',
          tokenPrefix: 'knp_live_exa',
          accountId: 'acc_42',
          scopes: ['network:read', 'network:publish']
        },
        { configDir: dir }
      )

      assert.equal(savedPath, getCredentialsPath({ configDir: dir }))
      if (process.platform !== 'win32') {
        const mode = fs.statSync(savedPath).mode & 0o777
        assert.equal(mode, 0o600)
        const dirMode = fs.statSync(dir).mode & 0o777
        assert.equal(dirMode, 0o700)
      }

      const loaded = loadAuth(undefined, { configDir: dir, env: {} })
      assert.ok(loaded)
      assert.equal(loaded.source, 'file')
      assert.equal(loaded.token, 'knp_live_exampleTokenValue1234567890')
      assert.equal(loaded.serverUrl, 'http://127.0.0.1:27081')
      assert.equal(loaded.tokenId, 'pat_123')
      assert.equal(loaded.accountId, 'acc_42')
      assert.deepEqual(loaded.scopes, ['network:read', 'network:publish'])

      assert.equal(clearCredentials({ configDir: dir }), true)
      assert.equal(clearCredentials({ configDir: dir }), false)
      assert.equal(loadAuth(undefined, { configDir: dir, env: {} }), null)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses to read credentials file with insecure POSIX permissions', () => {
    if (process.platform === 'win32') {
      return
    }
    const dir = makeTempDir()
    try {
      const filePath = saveCredentials(
        {
          token: 'knp_live_secretTokenValue1234567890',
          serverUrl: DEFAULT_SERVER_URL
        },
        { configDir: dir }
      )
      fs.chmodSync(filePath, 0o644)
      assert.throws(() => readStoredCredentials({ configDir: dir }), /insecure permissions/i)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('prefers KNOTPORT_NETWORK_TOKEN env override over stored credentials', () => {
    const dir = makeTempDir()
    try {
      saveCredentials(
        {
          token: 'knp_live_fileToken1234567890',
          serverUrl: 'https://stored.example.com'
        },
        { configDir: dir }
      )

      const loaded = loadAuth(undefined, {
        configDir: dir,
        env: {
          KNOTPORT_NETWORK_TOKEN: 'knp_live_envOverride1234567890',
          KNOTPORT_NETWORK_URL: 'http://127.0.0.1:27081/'
        }
      })
      assert.ok(loaded)
      assert.equal(loaded.source, 'env')
      assert.equal(loaded.token, 'knp_live_envOverride1234567890')
      assert.equal(loaded.serverUrl, 'http://127.0.0.1:27081')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resolves server URL with explicit > env > stored > default precedence', () => {
    assert.equal(
      resolveServerUrl(
        'https://explicit.test/',
        { serverUrl: 'https://stored.test' },
        { env: { KNOTPORT_NETWORK_URL: 'https://env.test' } }
      ),
      'https://explicit.test'
    )
    assert.equal(
      resolveServerUrl(
        undefined,
        { serverUrl: 'https://stored.test' },
        { env: { KNOTPORT_NETWORK_URL: 'https://env.test/' } }
      ),
      'https://env.test'
    )
    assert.equal(
      resolveServerUrl(undefined, { serverUrl: 'https://stored.test/' }, { env: {} }),
      'https://stored.test'
    )
    assert.equal(resolveServerUrl(undefined, null, { env: {} }), DEFAULT_SERVER_URL)
  })
})
