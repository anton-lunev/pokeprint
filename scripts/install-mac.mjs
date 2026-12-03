// Builds, verifies, installs/updates /Applications/PokePrint.app, and relaunches it.
// Usage:
//   npm run install:mac
//   npm run update:mac                      (same + bumps patch version)
//   node scripts/install-mac.mjs [--bump=patch|minor|major] [--no-test] [--no-launch] [--dest=/Applications]

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_NAME = 'PokePrint.app';
const BUNDLE_ID = 'local.pokeprint.app';
const VALID_BUMPS = new Set(['patch', 'minor', 'major']);

if (process.platform !== 'darwin') {
  console.error('install-mac.mjs only runs on macOS.');
  process.exit(1);
}

const args = process.argv.slice(2);
const skipTests = args.includes('--no-test');
const skipLaunch = args.includes('--no-launch');
const bumpArg = args.find((a) => a.startsWith('--bump='))?.slice('--bump='.length) ?? null;
const destDir = path.resolve(args.find((a) => a.startsWith('--dest='))?.slice('--dest='.length) ?? '/Applications');

if (bumpArg && !VALID_BUMPS.has(bumpArg)) {
  console.error(`Invalid --bump value "${bumpArg}". Expected patch, minor, or major.`);
  process.exit(1);
}

function step(label) {
  console.log(`\n==> ${label}`);
}

function run(cmd, cmdArgs) {
  const result = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${cmdArgs.join(' ')} exited with code ${result.status}`);
  }
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return String(pkg.version ?? '0.0.0');
}

/** Matches the installed app's main process for pgrep/pkill. */
const APP_PROCESS = `${APP_NAME}/Contents/MacOS/PokePrint`;

function isRunning() {
  const res = spawnSync('pgrep', ['-f', APP_PROCESS], {
    stdio: 'ignore',
  });
  return res.status === 0;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function quitRunningApp() {
  if (!isRunning()) return;
  step('Quitting running PokéPrint');
  spawnSync('osascript', ['-e', `tell application id "${BUNDLE_ID}" to quit`], {
    stdio: 'ignore',
  });

  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && isRunning()) {
    await sleep(150);
  }

  if (isRunning()) {
    spawnSync('pkill', ['-f', APP_PROCESS], { stdio: 'ignore' });
    await sleep(400);
  }
}

function findBuiltApp() {
  const candidates = [
    path.join(ROOT, 'release', `mac-${process.arch}`, APP_NAME),
    path.join(ROOT, 'release', 'mac-arm64', APP_NAME),
    path.join(ROOT, 'release', 'mac', APP_NAME),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not find built ${APP_NAME} under release/`);
}

function cleanPath(target) {
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

function installBundle(builtApp, destApp) {
  const stagingApp = path.join(destDir, `.${APP_NAME}.new`);
  const backupApp = path.join(destDir, `.${APP_NAME}.old`);
  cleanPath(stagingApp);
  cleanPath(backupApp);

  try {
    execFileSync('ditto', [builtApp, stagingApp], { stdio: 'inherit' });
    execFileSync('codesign', ['-v', '--deep', '--strict', stagingApp], { stdio: 'inherit' });

    if (fs.existsSync(destApp)) {
      fs.renameSync(destApp, backupApp);
    }
    try {
      fs.renameSync(stagingApp, destApp);
    } catch (swapErr) {
      // Restore previous installation if moving the new bundle into place failed.
      if (fs.existsSync(backupApp) && !fs.existsSync(destApp)) {
        fs.renameSync(backupApp, destApp);
      }
      throw swapErr;
    }
    cleanPath(backupApp);
  } catch (err) {
    cleanPath(stagingApp);
    throw err;
  }
}

async function main() {
  const destApp = path.join(destDir, APP_NAME);
  const isUpdate = fs.existsSync(destApp);

  try {
    fs.mkdirSync(destDir, { recursive: true });
    fs.accessSync(destDir, fs.constants.W_OK);
  } catch {
    throw new Error(`Cannot write to ${destDir}. Re-run with --dest="$HOME/Applications" or check permissions.`);
  }

  // Checks run before the version bump, so a failing test or type error never leaves package.json bumped.
  if (!skipTests) {
    step('Running tests');
    run('npm', ['test']);
  }

  step('Type-checking');
  run('npx', ['tsc', '-b']);

  if (bumpArg) {
    step(`Bumping ${bumpArg} version`);
    run('npm', ['version', bumpArg, '--no-git-tag-version']);
  }

  const version = readPackageVersion();

  step(`Packaging PokéPrint v${version} for macOS`);
  run('npm', ['run', 'dist:mac']);

  const builtApp = findBuiltApp();
  step('Verifying built bundle signature');
  execFileSync('codesign', ['-v', '--deep', '--strict', builtApp], { stdio: 'inherit' });

  await quitRunningApp();

  step(`${isUpdate ? 'Updating' : 'Installing'} ${destApp}`);
  installBundle(builtApp, destApp);

  if (!skipLaunch) {
    step('Launching PokéPrint');
    const launchEnv = { ...process.env };
    delete launchEnv.ELECTRON_RUN_AS_NODE;
    execFileSync('open', [destApp], { env: launchEnv, stdio: 'inherit' });
  }

  console.log(`\n✓ ${isUpdate ? 'Updated' : 'Installed'} PokéPrint v${version} at ${destApp}`);
}

main().catch((err) => {
  console.error(`\nInstall failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
