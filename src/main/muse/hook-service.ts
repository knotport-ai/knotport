import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import type { SFTPWrapper } from 'ssh2'

// Muse allowlists hook environment variables; persist Knotport coordinates to preserve attribution.
import type { AgentHookInstallStatus } from '../../shared/agent-hook-listener/configuration/agent-hook-types'
import { buildWindowsAgentHookCurlPostCommand } from '../agent-hooks/installation/commands/windows-agent-hook-post-command'
import { writeHooksJson } from '../agent-hooks/installation/configuration/hooks-json-write'
import { writeManagedScript } from '../agent-hooks/installation/scripts/managed-hook-script-write'
import { refreshManagedScriptIfPresent } from '../agent-hooks/installation/scripts/managed-hook-script-refresh'
import {
  readTextFileRemote,
  writeTextFileRemoteAtomic
} from '../agent-hooks/installation/remote/hook-text-files-remote'
import { writeManagedScriptRemote } from '../agent-hooks/installation/scripts/managed-script-write-remote'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import { buildPosixAgentHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import {
  buildMuseManagedHooksFile,
  getMuseConfigPath,
  getMuseManagedCommand,
  getMuseManagedHooksPath,
  getMuseManagedScriptPath,
  getMuseRemoteConfigPath,
  getMuseRemoteManagedCommand,
  getMuseRemoteManagedHooksPath,
  refreshMuseManagedHooksFile
} from './hook-settings'
import {
  hasKnotportEnvVars,
  parseMuseSettingsText,
  readMuseSettingsSource,
  serializeMuseSettings
} from './hook-config-json'
import { buildStatus } from './hook-status'

function getManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      buildWindowsAgentHookCurlPostCommand('muse'),
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    ...buildPosixHookPayloadCapture(),
    ...buildPosixHookSpoolLines('muse'),
    // Reload live coordinates for PTYs surviving restarts; silence source-file races to keep hooks fail-open.
    'if [ -n "$KNOTPORT_AGENT_HOOK_ENDPOINT" ] && [ -r "$KNOTPORT_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$KNOTPORT_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$KNOTPORT_AGENT_HOOK_PORT" ] || [ -z "$KNOTPORT_AGENT_HOOK_TOKEN" ] || [ -z "$KNOTPORT_PANE_KEY" ]; then',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    // Redirect the entire transport branch and spool failed posts without blocking agents.
    ...buildPosixAgentHookPostCommand('muse').map((line, index, lines) =>
      index === lines.length - 1 ? `${line} >/dev/null 2>&1 || spool_hook_event` : line
    ),
    'exit 0',
    ''
  ].join('\n')
}

function readManagedHooksFile(managedHooksPath: string): string | null {
  if (!existsSync(managedHooksPath)) {
    return ''
  }
  try {
    return readFileSync(managedHooksPath, 'utf-8')
  } catch {
    return null
  }
}

export class MuseHookService {
  async refreshManagedScripts(): Promise<void> {
    const present = await refreshManagedScriptIfPresent(
      getMuseManagedScriptPath(),
      getManagedScript()
    )
    if (present && process.platform === 'win32') {
      await refreshMuseManagedHooksFile()
    }
  }

  getStatus(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    const pointer =
      typeof source.config.managed_hooks_path === 'string'
        ? source.config.managed_hooks_path
        : undefined
    return buildStatus(
      source.config,
      pointer,
      managedHooksPath,
      readManagedHooksFile(managedHooksPath),
      configPath
    )
  }

  install(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    const existingPointer =
      typeof source.config.managed_hooks_path === 'string'
        ? source.config.managed_hooks_path
        : undefined
    if (existingPointer !== undefined && existingPointer !== managedHooksPath) {
      return {
        agent: 'muse',
        state: 'not_installed',
        configPath,
        managedHooksPresent: false,
        detail: `managed_hooks_path points at ${existingPointer}; leaving the user's managed hooks untouched`
      }
    }
    const scriptPath = getMuseManagedScriptPath()
    const command = getMuseManagedCommand(scriptPath)
    // Publish script/hooks before settings can point at them.
    writeManagedScript(scriptPath, getManagedScript())
    writeHooksJson(
      managedHooksPath,
      { hooks: {} },
      {
        serialized: buildMuseManagedHooksFile(command)
      }
    )
    const nextText = serializeMuseSettings(source.text, managedHooksPath)
    if (source.text !== nextText) {
      writeHooksJson(configPath, source.config, { serialized: nextText })
    }
    return this.getStatus()
  }

  async installRemote(sftp: SFTPWrapper, remoteHome: string): Promise<AgentHookInstallStatus> {
    const remoteConfigPath = getMuseRemoteConfigPath(remoteHome)
    const remoteScriptPath = `${remoteHome.replace(/\/$/, '')}/.knotport/agent-hooks/muse-hook.sh`
    const remoteManagedHooksPath = getMuseRemoteManagedHooksPath(remoteHome)
    try {
      const body = await readTextFileRemote(sftp, remoteConfigPath)
      const config = body === null ? {} : parseMuseSettingsText(body, 'remote Muse settings.json')
      if (!config) {
        return {
          agent: 'muse',
          state: 'error',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: 'Could not parse remote Muse settings.json'
        }
      }
      const existingPointer =
        typeof config.managed_hooks_path === 'string' ? config.managed_hooks_path : undefined
      if (existingPointer !== undefined && existingPointer !== remoteManagedHooksPath) {
        return {
          agent: 'muse',
          state: 'not_installed',
          configPath: remoteConfigPath,
          managedHooksPresent: false,
          detail: `managed_hooks_path points at ${existingPointer}; leaving the user's managed hooks untouched`
        }
      }
      const command = getMuseRemoteManagedCommand(remoteScriptPath)
      // Publish script/hooks before settings can point at them.
      await writeManagedScriptRemote(sftp, remoteScriptPath, getManagedScript('posix'))
      await writeTextFileRemoteAtomic(
        sftp,
        remoteManagedHooksPath,
        buildMuseManagedHooksFile(command)
      )
      await writeTextFileRemoteAtomic(
        sftp,
        remoteConfigPath,
        serializeMuseSettings(body, remoteManagedHooksPath)
      )
      return {
        agent: 'muse',
        state: 'installed',
        configPath: remoteConfigPath,
        managedHooksPresent: true,
        detail: null
      }
    } catch (err) {
      return {
        agent: 'muse',
        state: 'error',
        configPath: remoteConfigPath,
        managedHooksPresent: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    }
  }

  remove(): AgentHookInstallStatus {
    const configPath = getMuseConfigPath()
    const managedHooksPath = getMuseManagedHooksPath()
    const source = readMuseSettingsSource(configPath)
    if (!source) {
      return {
        agent: 'muse',
        state: 'error',
        configPath,
        managedHooksPresent: false,
        detail: 'Could not read Muse settings.json'
      }
    }
    // Builds before the env-var cleanup dropped only the pointer; finish those too.
    const pointer = source.config.managed_hooks_path
    if (
      pointer === managedHooksPath ||
      (pointer === undefined && hasKnotportEnvVars(source.config))
    ) {
      const nextText = serializeMuseSettings(source.text, undefined)
      if (source.text !== nextText) {
        writeHooksJson(configPath, source.config, { serialized: nextText })
      }
    }
    try {
      if (existsSync(managedHooksPath)) {
        unlinkSync(managedHooksPath)
      }
    } catch {}
    return this.getStatus()
  }
}

export const museHookService = new MuseHookService()
