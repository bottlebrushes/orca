import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const STATE_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['state', 'import-official'],
    summary: 'Import allowlisted state from official Orca into Orca Fork',
    usage:
      'orca-fork state import-official [--dry-run] [--force] [--source <dir>] [--target <dir>] [--skip-terminal-history] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'dry-run',
      'force',
      'source',
      'target',
      'skip-terminal-history'
    ],
    notes: [
      'Imports repository/worktree metadata and safe preferences, never live PTY ownership, daemon credentials, browser sessions, or account secrets.',
      'Quit Orca Fork before applying an import. Official Orca may remain open so its live terminals can be inventoried for drain/resume.'
    ],
    examples: [
      'orca-fork state import-official --dry-run --json',
      'orca-fork state import-official',
      'orca-fork state import-official --force --skip-terminal-history'
    ]
  }
]
