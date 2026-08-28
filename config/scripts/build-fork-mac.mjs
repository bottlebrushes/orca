import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

if (process.platform !== 'darwin') {
  throw new Error('Orca Fork macOS builds must run on macOS')
}

const packageJson = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
const version = packageJson.version
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+-native\.\d+$/.test(version)) {
  throw new Error(`Fork version must match X.Y.Z-native.N; received ${String(version)}`)
}

const env = {
  ...process.env,
  ORCA_BUILD_COMMIT: execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim(),
  ORCA_FORK_ARM64_ONLY: '1',
  ORCA_LOCAL_BUILD_VERSION: version
}

for (const args of [
  ['run', 'verify:fork-contracts'],
  ['run', 'build:desktop'],
  ['run', 'build:computer-macos'],
  ['run', 'build:keyboard-layout-macos'],
  ['run', 'build:notification-status-macos'],
  ['run', 'ensure:electron-runtime']
]) {
  execFileSync('pnpm', args, { env, stdio: 'inherit' })
}
execFileSync(
  'pnpm',
  [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--mac',
    '--arm64',
    '--publish',
    'never'
  ],
  { env, stdio: 'inherit' }
)
