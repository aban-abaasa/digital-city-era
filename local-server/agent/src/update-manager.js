import { createHash, randomBytes } from 'node:crypto';
import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

const webRoot = resolve(process.env.LOCAL_WEB_ROOT || '/var/lib/local-web');
const appRoot = join(webRoot, 'app');
const stagingRoot = join(webRoot, '.updates');
const backupRoot = join(webRoot, '.backups');
const maxManifestBytes = 2 * 1024 * 1024;
const maxFileBytes = 25 * 1024 * 1024;
const maxTotalBytes = 200 * 1024 * 1024;
const maxFileCount = 3000;
const versionPattern = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const sha256Pattern = /^[a-f0-9]{64}$/i;

function safeVersion(value) {
  const version = String(value || '').trim();
  if (!versionPattern.test(version)) throw new Error('The local server update version is invalid.');
  return version;
}

function compareVersionNumbers(left, right) {
  const parse = (value) => {
    const parts = String(value).split('.');
    return parts.length >= 1 && parts.every((part) => /^\d+$/.test(part))
      ? parts.map(Number)
      : null;
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return null;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = a[index] || 0;
    const rightPart = b[index] || 0;
    if (leftPart !== rightPart) return leftPart > rightPart ? 1 : -1;
  }
  return 0;
}

function safeRelativePath(value) {
  const pathname = String(value || '').replaceAll('\\', '/');
  if (!pathname || pathname.startsWith('/') || pathname.includes('\0')) {
    throw new Error('The local server update contains an invalid file path.');
  }
  const normalized = pathname.split('/').filter(Boolean).join('/');
  if (normalized.split('/').some((part) => part === '..' || part === '.')) {
    throw new Error('The local server update contains an unsafe file path.');
  }
  if (normalized.toLowerCase() === 'runtime-config.js' || normalized.startsWith('.')) {
    throw new Error('The local server update cannot replace local runtime configuration.');
  }
  return normalized;
}

function assertInside(parent, candidate) {
  const root = resolve(parent);
  const target = resolve(candidate);
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error('The local server update escaped its staging directory.');
  }
  return target;
}

async function fetchBytes(url, maxBytes, label) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${label} could not be downloaded (${response.status}).`);
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) throw new Error(`${label} is larger than the safe update limit.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) throw new Error(`${label} is larger than the safe update limit.`);
  return bytes;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readCurrentVersion() {
  try {
    const raw = await readFile(join(webRoot, '.local-server-release.json'), 'utf8');
    return safeVersion(JSON.parse(raw)?.version);
  } catch {
    return '0.0.0';
  }
}

async function hasAppShell() {
  try {
    await readFile(join(appRoot, 'index.html'));
    return true;
  } catch {
    return false;
  }
}

function updateManifestUrl(payload) {
  const manifestUrl = new URL(String(payload.manifest_url || payload.manifestUrl || ''));
  if (manifestUrl.protocol !== 'https:') {
    throw new Error('Local server updates must come from an HTTPS release manifest.');
  }
  return manifestUrl;
}

function validateManifest(manifest, manifestUrl, expectedHash) {
  if (manifest?.product !== 'digital-city-era-local-server') {
    throw new Error('The downloaded update is for a different product.');
  }
  const version = safeVersion(manifest.version);
  if (Number(manifest.updateProtocol) !== 1) throw new Error('This local server does not support the update protocol in the release.');
  if (!Array.isArray(manifest.files) || manifest.files.length < 1 || manifest.files.length > maxFileCount) {
    throw new Error('The local server update manifest contains an invalid file list.');
  }
  if (!sha256Pattern.test(String(expectedHash || ''))) {
    throw new Error('The cloud update request is missing a valid manifest checksum.');
  }
  const basePath = String(manifest.basePath || '').trim();
  const baseUrl = new URL(basePath || './', manifestUrl);
  if (baseUrl.origin !== manifestUrl.origin || !baseUrl.pathname.endsWith('/')) {
    throw new Error('The release manifest points outside its release directory.');
  }

  let totalBytes = 0;
  const seenPaths = new Set();
  const files = manifest.files.map((entry) => {
    const path = safeRelativePath(entry?.path);
    if (seenPaths.has(path)) throw new Error(`The release manifest lists ${path} more than once.`);
    seenPaths.add(path);
    const size = Number(entry?.size);
    const checksum = String(entry?.sha256 || '').toLowerCase();
    if (!Number.isSafeInteger(size) || size < 0 || size > maxFileBytes || !sha256Pattern.test(checksum)) {
      throw new Error(`The release manifest contains invalid metadata for ${path}.`);
    }
    totalBytes += size;
    if (totalBytes > maxTotalBytes) throw new Error('The local server update is larger than the safe total limit.');
    return { path, size, sha256: checksum, url: new URL(path, baseUrl).toString() };
  });
  if (!files.some((file) => file.path === 'index.html')) {
    throw new Error('The local server update does not contain the required app index.html.');
  }
  return { version, files };
}

async function downloadManifest(manifestUrl, expectedHash) {
  const bytes = await fetchBytes(manifestUrl, maxManifestBytes, 'The update manifest');
  if (sha256(bytes) !== String(expectedHash).toLowerCase()) {
    throw new Error('The downloaded update manifest failed its checksum verification.');
  }
  let manifest;
  try {
    manifest = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new Error('The downloaded update manifest is not valid JSON.');
  }
  return validateManifest(manifest, manifestUrl, expectedHash);
}

async function removeOldBackups() {
  let entries = [];
  try { entries = await readdir(backupRoot, { withFileTypes: true }); } catch { return; }
  const backups = entries
    .filter((entry) => entry.isDirectory() && /^app-[0-9A-Za-z._-]+$/.test(entry.name))
    .sort((left, right) => right.name.localeCompare(left.name));
  for (const entry of backups.slice(2)) {
    await rm(assertInside(backupRoot, join(backupRoot, entry.name)), { recursive: true, force: true });
  }
}

async function copyDirectoryContents(source, destination, options = {}) {
  await mkdir(destination, { recursive: true });
  const entries = (await readdir(source, { withFileTypes: true }))
    .sort((left, right) => {
      if (!options.indexLast) return 0;
      return Number(left.name === 'index.html') - Number(right.name === 'index.html');
    });
  for (const entry of entries) {
    const sourcePath = join(source, entry.name);
    const destinationPath = join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyDirectoryContents(sourcePath, destinationPath, options);
    } else {
      await cp(sourcePath, destinationPath, { force: true });
    }
  }
}

async function swapApp(stagedApp, version, currentVersion) {
  const backupName = `app-${Date.now()}-${currentVersion}`;
  const backupApp = join(backupRoot, backupName);
  const releaseFile = join(webRoot, '.local-server-release.json');
  let previousRelease = null;
  try { previousRelease = await readFile(releaseFile); } catch { /* legacy install has no release marker */ }
  await mkdir(backupRoot, { recursive: true });
  let hadCurrentApp = false;
  try {
    await readdir(appRoot);
    hadCurrentApp = true;
  } catch { /* a damaged install may have no app directory yet */ }

  try {
    // Do not rename the live app directory. It is a Docker bind mount on
    // Windows, where directory renames can detach the nginx mount and leave
    // every SPA route returning 500. Keep a copy for rollback, then copy the
    // verified release contents into the existing mount.
    if (hadCurrentApp) await copyDirectoryContents(appRoot, backupApp);
    // Keep the current index serving the old, complete app until every new
    // asset is in the live bind mount. Publishing index.html last prevents a
    // browser from seeing a new shell whose hashed assets are not ready yet.
    await copyDirectoryContents(stagedApp, appRoot, { indexLast: true });
    await readFile(join(appRoot, 'index.html'));
    await writeFile(
      releaseFile,
      `${JSON.stringify({ product: 'digital-city-era-local-server', version, updatedAt: new Date().toISOString() })}\n`,
      'utf8'
    );
  } catch (error) {
    try {
      if (hadCurrentApp) {
        await copyDirectoryContents(backupApp, appRoot, { indexLast: true });
      }
      if (previousRelease) await writeFile(releaseFile, previousRelease);
      else await rm(releaseFile, { force: true });
    } catch (rollbackError) {
      throw new Error(`Update promotion failed and automatic rollback also failed: ${rollbackError.message}`);
    }
    throw new Error(`Update promotion failed; the previous app was restored: ${error.message}`);
  }
  await removeOldBackups().catch((error) => {
    console.warn(`[local-sync] update backup cleanup skipped: ${error.message}`);
  });
  return { version, previousVersion: currentVersion, backupName };
}

export async function applyVerifiedWebUpdate(payload) {
  const currentVersion = await readCurrentVersion();
  const expectedVersion = safeVersion(payload.release_version || payload.releaseVersion);
  // Reapply the same release when an interrupted Windows bind-mount update
  // left nginx without an index.html. Healthy installations still skip an
  // already-installed version as before.
  if (expectedVersion === currentVersion && await hasAppShell()) {
    return { status: 'skipped', version: currentVersion, previousVersion: currentVersion };
  }
  if (currentVersion !== '0.0.0' && compareVersionNumbers(expectedVersion, currentVersion) === -1) {
    throw new Error(`The requested release ${expectedVersion} is older than the installed release ${currentVersion}.`);
  }

  const manifestUrl = updateManifestUrl(payload);
  const manifest = await downloadManifest(
    manifestUrl,
    String(payload.manifest_sha256 || payload.manifestSha256 || '').toLowerCase()
  );
  if (manifest.version !== expectedVersion) throw new Error('The release version does not match the cloud update request.');

  const stageName = `${manifest.version}-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const stageRoot = assertInside(stagingRoot, join(stagingRoot, stageName));
  await mkdir(stageRoot, { recursive: true });
  try {
    for (const file of manifest.files) {
      const bytes = await fetchBytes(file.url, file.size, `Update file ${file.path}`);
      if (bytes.byteLength !== file.size || sha256(bytes) !== file.sha256) {
        throw new Error(`Update file ${file.path} failed checksum verification.`);
      }
      const destination = assertInside(stageRoot, join(stageRoot, file.path));
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
    }
    return await swapApp(stageRoot, manifest.version, currentVersion);
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

export { readCurrentVersion };
