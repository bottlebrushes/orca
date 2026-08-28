import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDefaultPersistedState, SCHEMA_VERSION } from '../shared/constants'
import {
  OFFICIAL_STATE_SETTINGS_KEYS,
  OFFICIAL_STATE_UI_KEYS,
  OFFICIAL_STATE_WORKSPACE_KEYS
} from '../shared/official-state-import-policy'
import type { PersistedState } from '../shared/persisted-state-types'

const PRIVATE_DIRECTORY_MODE = 0o700
const PRIVATE_FILE_MODE = 0o600
const OFFICIAL_CLI_DEFAULT = '/Applications/Orca.app/Contents/Resources/bin/orca'

export type OfficialStateImportOptions = {
  sourceDir: string
  targetDir: string
  dryRun: boolean
  force: boolean
  copyTerminalHistory: boolean
  officialCliPath?: string
  now?: Date
}

export type OfficialStateImportResult = {
  dryRun: boolean
  sourceDir: string
  targetDir: string
  archiveDir: string | null
  imported: {
    repos: number
    projects: number
    worktrees: number
    folderWorkspaces: number
    automations: number
    settings: number
    ui: number
  }
  excludedRuntimeState: string[]
  liveSessionInventory: {
    available: boolean
    worktrees: number
    terminals: number
    error?: string
  }
  resumeSources: string[]
  terminalHistoryCopied: boolean
}

type LiveInventory = {
  collectedAt: string
  worktrees: unknown[]
  terminals: unknown[]
  error?: string
}

function parseJsonObject(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} does not contain a JSON object`)
  }
  return value as Record<string, unknown>
}

function copySelectedKeys(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  keys: readonly string[]
): number {
  let copied = 0
  for (const key of keys) {
    if (source[key] === undefined) continue
    target[key] = structuredClone(source[key])
    copied += 1
  }
  return copied
}

function processIsAlive(pid: unknown): boolean {
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function assertTargetRuntimeStopped(targetDir: string): void {
  const runtimePath = join(targetDir, 'orca-runtime.json')
  if (!existsSync(runtimePath)) return
  try {
    const runtime = parseJsonObject(runtimePath)
    if (processIsAlive(runtime.pid)) {
      throw new Error('Orca Fork is running; quit it before importing state')
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('is running')) throw error
  }
}

function runOfficialCli(cliPath: string, args: string[]): Record<string, unknown> {
  const stdout = execFileSync(cliPath, [...args, '--json'], {
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024
  })
  const response: unknown = JSON.parse(stdout)
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new Error('Official Orca CLI returned an invalid response')
  }
  const envelope = response as Record<string, unknown>
  if (envelope.ok !== true || !envelope.result || typeof envelope.result !== 'object') {
    throw new Error('Official Orca CLI request failed')
  }
  return envelope.result as Record<string, unknown>
}

function collectLiveInventory(cliPath: string, now: Date): LiveInventory {
  if (!existsSync(cliPath)) {
    return {
      collectedAt: now.toISOString(),
      worktrees: [],
      terminals: [],
      error: 'official CLI not found'
    }
  }
  try {
    const result = runOfficialCli(cliPath, ['worktree', 'ps'])
    const worktrees = Array.isArray(result.worktrees) ? result.worktrees : []
    const terminals: unknown[] = []
    for (const worktree of worktrees) {
      if (!worktree || typeof worktree !== 'object') continue
      const row = worktree as Record<string, unknown>
      if (typeof row.liveTerminalCount !== 'number' || row.liveTerminalCount <= 0) continue
      if (typeof row.worktreeId !== 'string') continue
      const terminalResult = runOfficialCli(cliPath, [
        'terminal',
        'list',
        '--worktree',
        `id:${row.worktreeId}`
      ])
      if (Array.isArray(terminalResult.terminals)) terminals.push(...terminalResult.terminals)
    }
    return { collectedAt: now.toISOString(), worktrees, terminals }
  } catch (error) {
    return {
      collectedAt: now.toISOString(),
      worktrees: [],
      terminals: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function buildImportedState(source: Record<string, unknown>): {
  state: PersistedState
  settingCount: number
  uiCount: number
} {
  if (source.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(
      `Official Orca state schema ${String(source.schemaVersion)} is incompatible with fork schema ${SCHEMA_VERSION}`
    )
  }
  const state = getDefaultPersistedState(homedir())
  const stateRecord = state as unknown as Record<string, unknown>
  copySelectedKeys(stateRecord, source, OFFICIAL_STATE_WORKSPACE_KEYS)
  const sourceSettings =
    source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings)
      ? (source.settings as Record<string, unknown>)
      : {}
  const sourceUi =
    source.ui && typeof source.ui === 'object' && !Array.isArray(source.ui)
      ? (source.ui as Record<string, unknown>)
      : {}
  const settingCount = copySelectedKeys(
    state.settings as unknown as Record<string, unknown>,
    sourceSettings,
    OFFICIAL_STATE_SETTINGS_KEYS
  )
  const uiCount = copySelectedKeys(
    state.ui as unknown as Record<string, unknown>,
    sourceUi,
    OFFICIAL_STATE_UI_KEYS
  )
  return { state, settingCount, uiCount }
}

function writePrivateJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: PRIVATE_FILE_MODE
  })
  chmodSync(path, PRIVATE_FILE_MODE)
}

export function importOfficialOrcaState(
  options: OfficialStateImportOptions
): OfficialStateImportResult {
  const sourceStatePath = join(options.sourceDir, 'orca-data.json')
  const targetStatePath = join(options.targetDir, 'orca-data.json')
  if (!existsSync(sourceStatePath))
    throw new Error(`Official Orca state not found: ${sourceStatePath}`)
  if (!options.dryRun) assertTargetRuntimeStopped(options.targetDir)
  if (existsSync(targetStatePath) && !options.force && !options.dryRun) {
    throw new Error(
      'Fork state already exists; use --force to replace it after reviewing --dry-run'
    )
  }

  const source = parseJsonObject(sourceStatePath)
  const { state, settingCount, uiCount } = buildImportedState(source)
  const now = options.now ?? new Date()
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const archiveDir = options.dryRun
    ? null
    : join(options.targetDir, 'imports', `official-orca-${stamp}`)
  const liveInventory = collectLiveInventory(options.officialCliPath ?? OFFICIAL_CLI_DEFAULT, now)
  const resumeSources = [
    join(homedir(), '.omp', 'agent', 'sessions'),
    join(homedir(), '.codex', 'sessions'),
    join(homedir(), '.claude', 'projects'),
    join(options.sourceDir, 'terminal-history')
  ].filter(existsSync)

  const result: OfficialStateImportResult = {
    dryRun: options.dryRun,
    sourceDir: options.sourceDir,
    targetDir: options.targetDir,
    archiveDir,
    imported: {
      repos: state.repos.length,
      projects: state.projects.length,
      worktrees: Object.keys(state.worktreeMeta).length,
      folderWorkspaces: state.folderWorkspaces.length,
      automations: state.automations.length,
      settings: settingCount,
      ui: uiCount
    },
    excludedRuntimeState: [
      'workspaceSession',
      'workspaceSessionsByHostId',
      'sshRemotePtyLeases',
      'sshPtyConsumerRecoveries',
      'claudeLivePtySessionIds',
      'legacyPaneKeyAliasEntries',
      'automationRuns',
      'account and credential selectors',
      'browser cookies and session partitions',
      'runtime, daemon, singleton, and update metadata'
    ],
    liveSessionInventory: {
      available: liveInventory.error === undefined,
      worktrees: liveInventory.worktrees.length,
      terminals: liveInventory.terminals.length,
      ...(liveInventory.error ? { error: liveInventory.error } : {})
    },
    resumeSources,
    terminalHistoryCopied: false
  }

  if (options.dryRun || !archiveDir) return result

  mkdirSync(archiveDir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  chmodSync(archiveDir, PRIVATE_DIRECTORY_MODE)
  copyFileSync(sourceStatePath, join(archiveDir, 'official-orca-data.json'))
  chmodSync(join(archiveDir, 'official-orca-data.json'), PRIVATE_FILE_MODE)
  if (existsSync(targetStatePath)) {
    copyFileSync(targetStatePath, join(archiveDir, 'fork-state-before-import.json'))
    chmodSync(join(archiveDir, 'fork-state-before-import.json'), PRIVATE_FILE_MODE)
  }
  writePrivateJson(join(archiveDir, 'live-sessions.json'), liveInventory)
  writePrivateJson(join(archiveDir, 'resume-sources.json'), { paths: resumeSources })

  const sourceHistoryDir = join(options.sourceDir, 'terminal-history')
  if (options.copyTerminalHistory && existsSync(sourceHistoryDir)) {
    cpSync(sourceHistoryDir, join(archiveDir, 'terminal-history'), { recursive: true })
    result.terminalHistoryCopied = true
  }

  mkdirSync(options.targetDir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  const temporaryStatePath = join(options.targetDir, `.orca-data-import-${process.pid}.tmp`)
  writePrivateJson(temporaryStatePath, state)
  renameSync(temporaryStatePath, targetStatePath)
  writePrivateJson(join(options.targetDir, 'official-state-import.json'), {
    importedAt: now.toISOString(),
    source: options.sourceDir,
    archive: archiveDir,
    result
  })
  return result
}

export function defaultOfficialStateImportPaths(appDataDir: string): {
  sourceDir: string
  targetDir: string
} {
  return {
    sourceDir: join(appDataDir, 'Orca'),
    targetDir: join(appDataDir, 'Orca Fork')
  }
}

export function formatOfficialStateImport(result: OfficialStateImportResult): string {
  const action = result.dryRun ? 'Would import' : 'Imported'
  const live = result.liveSessionInventory.available
    ? `${result.liveSessionInventory.terminals} live terminal(s) inventoried for drain/resume`
    : `live inventory unavailable: ${result.liveSessionInventory.error}`
  return [
    `${action} ${result.imported.repos} repo(s), ${result.imported.worktrees} worktree record(s), and ${result.imported.automations} automation(s).`,
    `${result.imported.settings} settings and ${result.imported.ui} UI preferences passed the allowlist.`,
    live,
    result.archiveDir ? `Archive: ${result.archiveDir}` : 'Dry run only; no files changed.'
  ].join('\n')
}
