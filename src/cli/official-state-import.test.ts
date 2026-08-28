import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../shared/constants'
import { importOfficialOrcaState } from './official-state-import'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('official Orca state import', () => {
  it('imports static workspace state while excluding live runtime and credentials', () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-fork-state-import-'))
    roots.push(root)
    const sourceDir = join(root, 'Orca')
    const targetDir = join(root, 'Orca Fork')
    mkdirSync(join(sourceDir, 'terminal-history', 'pty-1'), { recursive: true })
    writeFileSync(join(sourceDir, 'terminal-history', 'pty-1', 'output.log'), 'archived output')

    const source = getDefaultPersistedState('/Users/test')
    source.repos.push({
      id: 'repo-1',
      path: '/work/repo',
      displayName: 'repo',
      badgeColor: '#737373',
      addedAt: 1
    })
    source.worktreeMeta['repo-1::/work/repo'] = {
      displayName: 'main',
      comment: '',
      linkedIssue: null,
      linkedPR: null,
      linkedLinearIssue: null,
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 1,
      lastActivityAt: 2
    }
    source.settings.theme = 'dark'
    source.settings.claudeManagedAccounts = [
      {
        id: 'secret-account',
        email: 'secret@example.com',
        managedAuthPath: '/secret/auth.json',
        managedAuthRuntime: 'host',
        authMethod: 'subscription-oauth',
        createdAt: 1,
        updatedAt: 1,
        lastAuthenticatedAt: 1
      }
    ]
    source.workspaceSession.activeTabId = 'live-tab'
    source.automationRuns.push({ id: 'run-1' } as never)
    writeFileSync(join(sourceDir, 'orca-data.json'), JSON.stringify(source))

    const dryRun = importOfficialOrcaState({
      sourceDir,
      targetDir,
      dryRun: true,
      force: false,
      copyTerminalHistory: true,
      officialCliPath: join(root, 'missing-orca'),
      now: new Date('2026-08-28T12:00:00.000Z')
    })
    expect(dryRun.imported.repos).toBe(1)
    expect(dryRun.imported.worktrees).toBe(1)
    expect(dryRun.archiveDir).toBeNull()
    expect(existsSync(targetDir)).toBe(false)

    const applied = importOfficialOrcaState({
      sourceDir,
      targetDir,
      dryRun: false,
      force: false,
      copyTerminalHistory: true,
      officialCliPath: join(root, 'missing-orca'),
      now: new Date('2026-08-28T12:00:00.000Z')
    })
    const imported = JSON.parse(readFileSync(join(targetDir, 'orca-data.json'), 'utf8'))
    expect(imported.repos).toEqual(source.repos)
    expect(imported.worktreeMeta).toEqual(source.worktreeMeta)
    expect(imported.settings.theme).toBe('dark')
    expect(imported.settings.claudeManagedAccounts).toEqual([])
    expect(imported.workspaceSession.activeTabId).toBeNull()
    expect(imported.automationRuns).toEqual([])
    expect(applied.terminalHistoryCopied).toBe(true)
    expect(
      readFileSync(join(applied.archiveDir!, 'terminal-history', 'pty-1', 'output.log'), 'utf8')
    ).toBe('archived output')
  })

  it('refuses to replace existing fork state without force', () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-fork-state-import-force-'))
    roots.push(root)
    const sourceDir = join(root, 'Orca')
    const targetDir = join(root, 'Orca Fork')
    mkdirSync(sourceDir, { recursive: true })
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(sourceDir, 'orca-data.json'), JSON.stringify(getDefaultPersistedState(root)))
    writeFileSync(join(targetDir, 'orca-data.json'), '{}')

    expect(() =>
      importOfficialOrcaState({
        sourceDir,
        targetDir,
        dryRun: false,
        force: false,
        copyTerminalHistory: false,
        officialCliPath: join(root, 'missing-orca')
      })
    ).toThrow('Fork state already exists')
  })
})
