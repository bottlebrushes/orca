import forkBranding from '../../../config/fork-branding.json'
import { join } from 'node:path'

export const LINUX_CLI_COMMAND_NAME = forkBranding.cliCommand

/** Absolute path of the CLI launcher this app ships in its own resources bundle.
 *  Lives apart from cli-installer so callers that only need the path (PTY env
 *  assembly) don't pull in the installer's `electron` dependency. */
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): string | null {
  if (platform === 'darwin' || platform === 'linux') {
    return join(resourcesPath, 'bin', forkBranding.cliCommand)
  }
  if (platform === 'win32') {
    return join(resourcesPath, 'bin', `${forkBranding.cliCommand}.exe`)
  }
  return null
}
