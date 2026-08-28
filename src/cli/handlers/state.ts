import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  defaultOfficialStateImportPaths,
  formatOfficialStateImport,
  importOfficialOrcaState
} from '../official-state-import'
import type { CommandHandler } from '../dispatch'
import { RuntimeClientError } from '../runtime/types'

export const STATE_HANDLERS: Record<string, CommandHandler> = {
  'state import-official': async ({ flags, json }) => {
    const sourceFlag = flags.get('source')
    const targetFlag = flags.get('target')
    if (sourceFlag !== undefined && typeof sourceFlag !== 'string') {
      throw new RuntimeClientError('invalid_argument', '--source requires a directory')
    }
    if (targetFlag !== undefined && typeof targetFlag !== 'string') {
      throw new RuntimeClientError('invalid_argument', '--target requires a directory')
    }

    const appDataDir =
      process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : process.platform === 'win32'
          ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
          : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'))
    const defaults = defaultOfficialStateImportPaths(appDataDir)
    const result = importOfficialOrcaState({
      sourceDir: sourceFlag ?? defaults.sourceDir,
      targetDir: targetFlag ?? defaults.targetDir,
      dryRun: flags.get('dry-run') === true,
      force: flags.get('force') === true,
      copyTerminalHistory: flags.get('skip-terminal-history') !== true,
      officialCliPath: process.env.ORCA_OFFICIAL_CLI
    })

    if (json) {
      console.log(
        JSON.stringify(
          { id: 'state-import-official', ok: true, result, _meta: { runtimeId: 'offline' } },
          null,
          2
        )
      )
      return
    }
    console.log(formatOfficialStateImport(result))
  }
}
