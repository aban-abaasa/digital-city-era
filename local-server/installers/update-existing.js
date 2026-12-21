import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const installerDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(installerDir, '..');
const prompt = createInterface({ input: stdin, output: stdout });

const ask = async (question) => (await prompt.question(`${question}: `)).trim();
const fail = (message) => { throw new Error(message); };

function required(path, label) {
  if (!existsSync(path)) fail(`The update bridge is missing ${label}.`);
}

function runCompose(targetRoot, composeFiles, args, options = {}) {
  const hasInput = Object.prototype.hasOwnProperty.call(options, 'input');
  const result = spawnSync('docker', ['compose', ...composeFiles, ...args], {
    cwd: targetRoot,
    ...(hasInput ? { input: options.input, stdio: ['pipe', 'inherit', 'inherit'] } : { stdio: 'inherit' }),
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Docker Compose failed with exit code ${result.status}.`);
}

function removeIfPresent(path) {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
}

function copyDirectoryContents(source, destination, { indexLast = false } = {}) {
  mkdirSync(destination, { recursive: true });
  const entries = readdirSync(source, { withFileTypes: true }).sort((left, right) => {
    if (!indexLast) return 0;
    return Number(left.name === 'index.html') - Number(right.name === 'index.html');
  });
  for (const entry of entries) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);
    if (entry.isDirectory()) copyDirectoryContents(sourcePath, destinationPath, { indexLast });
    else cpSync(sourcePath, destinationPath, { force: true });
  }
}

async function main() {
  required(join(packageRoot, 'agent', 'src', 'index.js'), 'the new sync agent');
  required(join(packageRoot, 'agent', 'docker-compose.override.yml'), 'the new Compose update mount');
  required(join(packageRoot, 'agent', 'sql', 'local-sync-storage.sql'), 'the local sync storage schema');
  required(join(packageRoot, 'web', 'app', 'index.html'), 'the new app shell');
  required(join(packageRoot, 'release.json'), 'release metadata');

  const targetInput = process.argv[2] || await ask('Full path of the existing local-server installation folder');
  const targetRoot = resolve(targetInput);
  required(join(targetRoot, '.env'), 'the existing .env file');
  required(join(targetRoot, '.env.local-sync'), 'the existing .env.local-sync file');
  required(join(targetRoot, 'docker-compose.yml'), 'the existing docker-compose.yml');
  required(join(targetRoot, 'docker-compose.local-business.yml'), 'the existing local-business Compose file');
  // Older or interrupted updates may have lost web/app. The bootstrap package
  // contains a complete app shell and can repair that directory, so do not
  // reject the installation before the repair can run.
  required(join(targetRoot, 'local-server', 'web'), 'the existing local web directory');
  required(join(targetRoot, 'local-server', 'agent'), 'the existing sync agent');

  const confirmation = await ask('This safely updates the app shell and sync agent without stopping the local web app, reapplies the local sync schema, keeps Docker data volumes, and creates a rollback copy. Type UPDATE to continue');
  if (confirmation !== 'UPDATE') fail('Update cancelled.');

  const release = JSON.parse(readFileSync(join(packageRoot, 'release.json'), 'utf8'));
  const stamp = `${Date.now()}`;
  const localRoot = join(targetRoot, 'local-server');
  const webRoot = join(localRoot, 'web');
  const appRoot = join(webRoot, 'app');
  const stagingRoot = join(webRoot, '.updates');
  const backupRoot = join(webRoot, '.backups');
  const bridgeBackupRoot = join(localRoot, '.legacy-update-backups', stamp);
  const stagedApp = join(stagingRoot, `bootstrap-${stamp}`);
  const backupApp = join(backupRoot, `app-before-bootstrap-${stamp}`);
  const installedAgent = join(localRoot, 'agent');
  const backupAgent = join(bridgeBackupRoot, 'agent');
  const composeOverride = join(targetRoot, 'docker-compose.local-business.yml');
  const backupComposeOverride = join(bridgeBackupRoot, 'docker-compose.local-business.yml');
  const releaseFile = join(localRoot, 'release.json');
  const backupReleaseFile = join(bridgeBackupRoot, 'release.json');
  const packageReleaseFile = join(packageRoot, 'release.json');
  const hadReleaseFile = existsSync(releaseFile);
  const metadataFile = join(webRoot, '.local-server-release.json');
  const backupMetadataFile = join(bridgeBackupRoot, '.local-server-release.json');
  const hadMetadataFile = existsSync(metadataFile);

  const composeFiles = [
    '--env-file', '.env',
    '--env-file', '.env.local-sync',
    '-f', 'docker-compose.yml',
    '-f', 'docker-compose.local-business.yml',
  ];
  if (existsSync(join(targetRoot, 'docker-compose.lite.yml'))) {
    composeFiles.push('-f', 'docker-compose.lite.yml');
  }

  mkdirSync(stagingRoot, { recursive: true });
  mkdirSync(backupRoot, { recursive: true });
  mkdirSync(bridgeBackupRoot, { recursive: true });
  cpSync(join(packageRoot, 'web', 'app'), stagedApp, { recursive: true, force: true });

  let appPromoted = false;
  let agentMoved = false;
  let composeMoved = false;
  let releaseMoved = false;
  let releaseWritten = false;
  let metadataWriteStarted = false;
  try {
    console.log('\nPausing only the cloud sync agent; the local web app stays running...');
    runCompose(targetRoot, composeFiles, ['stop', 'business-local-sync-agent']);

    if (existsSync(appRoot)) {
      copyDirectoryContents(appRoot, backupApp);
      appPromoted = true;
    }
    renameSync(installedAgent, backupAgent);
    agentMoved = true;
    renameSync(composeOverride, backupComposeOverride);
    composeMoved = true;
    if (hadReleaseFile) {
      renameSync(releaseFile, backupReleaseFile);
      releaseMoved = true;
    }
    if (hadMetadataFile) cpSync(metadataFile, backupMetadataFile, { force: true });

    // Keep nginx attached to the existing app directory. Copy every asset
    // first and publish index.html last, so the running local web app never
    // points at a half-written release.
    copyDirectoryContents(stagedApp, appRoot, { indexLast: true });
    if (!existsSync(join(appRoot, 'index.html'))) throw new Error('The new app shell did not contain index.html.');
    cpSync(join(packageRoot, 'agent'), installedAgent, { recursive: true, force: true });
    cpSync(join(packageRoot, 'agent', 'docker-compose.override.yml'), composeOverride, { force: true });
    console.log('\nRepairing the complete local sync schema (including product deletion and cash sales)...');
    runCompose(targetRoot, composeFiles,
      ['exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
      { input: readFileSync(join(installedAgent, 'sql', 'local-sync-storage.sql'), 'utf8') }
    );
    cpSync(packageReleaseFile, releaseFile, { force: true });
    releaseWritten = true;
    metadataWriteStarted = true;
    writeFileSync(
      join(webRoot, '.local-server-release.json'),
      `${JSON.stringify({ product: release.product, version: release.version, updatedAt: new Date().toISOString() })}\n`,
      'utf8'
    );

    console.log('\nStarting the updated sync agent; the local web app was never stopped...');
    runCompose(targetRoot, composeFiles, ['up', '-d', '--build', 'business-local-sync-agent']);
    console.log(`\nSafe update bridge complete. App release: ${release.version}`);
    console.log('Your local database, receipts, staff accounts, Docker volumes, and runtime configuration were not replaced.');
  } catch (error) {
    console.error(`\nUpdate failed: ${error.message}`);
    try { runCompose(targetRoot, composeFiles, ['stop', 'business-local-sync-agent']); } catch { /* best effort before rollback */ }
    if (appPromoted && existsSync(backupApp)) {
      copyDirectoryContents(backupApp, appRoot, { indexLast: true });
    }
    if (agentMoved) removeIfPresent(installedAgent);
    if (agentMoved && existsSync(backupAgent)) renameSync(backupAgent, installedAgent);
    if (composeMoved) removeIfPresent(composeOverride);
    if (composeMoved && existsSync(backupComposeOverride)) renameSync(backupComposeOverride, composeOverride);
    if (releaseMoved || releaseWritten) removeIfPresent(releaseFile);
    if (releaseMoved && existsSync(backupReleaseFile)) renameSync(backupReleaseFile, releaseFile);
    if (metadataWriteStarted) removeIfPresent(metadataFile);
    if (hadMetadataFile && existsSync(backupMetadataFile)) cpSync(backupMetadataFile, metadataFile, { force: true });
    try { runCompose(targetRoot, composeFiles, ['up', '-d', '--build', 'business-local-sync-agent']); } catch (restartError) {
      console.error(`Automatic rollback restored files but the old services did not restart: ${restartError.message}`);
    }
    throw new Error('The previous app and configuration were restored. The database volume was not replaced; any completed idempotent schema repair remains in place.');
  } finally {
    removeIfPresent(stagedApp);
  }
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => prompt.close());
