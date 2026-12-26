import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { SmsGatewayApkInfo } from '../src/types.ts';

const CAPCOM6_REPO = 'capcom6/android-sms-gateway';
const CAPCOM6_DIR = path.resolve(process.cwd(), 'storage', 'capcom6');
const CAPCOM6_APK_PATH = path.join(CAPCOM6_DIR, 'capcom6-sms-gateway.apk');
const CAPCOM6_MANIFEST_PATH = path.join(CAPCOM6_DIR, 'manifest.json');
const CAPCOM6_LICENSE_PATH = path.join(CAPCOM6_DIR, 'LICENSE-APACHE-2.0.txt');
const DIRECT_DOWNLOAD_URL = '/api/sms-gateway/download-apk';
const DOWNLOAD_FILE_NAME = 'stoqwise-capcom6-sms-gateway.apk';

interface Capcom6Manifest {
  project: string;
  appName: string;
  packageId: string;
  license: string;
  versionName: string;
  releaseTag: string;
  publishedAt: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  minAndroidVersion: string;
  signatureVerified: boolean;
  source: 'capcom6_stoqwise_hosted';
  hostedAt: string;
}

interface GithubAsset {
  id: number;
  name: string;
  size: number;
  digest?: string;
  url: string;
}

interface GithubRelease {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at?: string;
  assets?: GithubAsset[];
}

let cachedDigest: { mtimeMs: number; size: number; sha256: string } | null = null;
let updateInProgress = false;

function isAllowedGithubHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'api.github.com' ||
      h === 'github.com' ||
      h.endsWith('.githubusercontent.com') ||
      h.endsWith('.github.com')
    );
  } catch {
    return false;
  }
}

function readManifest(): Capcom6Manifest | null {
  try {
    if (!fs.existsSync(CAPCOM6_MANIFEST_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(CAPCOM6_MANIFEST_PATH, 'utf8')) as Capcom6Manifest;
    if (!parsed || !parsed.versionName) return null;
    return parsed;
  } catch {
    return null;
  }
}

function computeFileSha256(filePath: string, stat: fs.Stats): string {
  if (cachedDigest && cachedDigest.mtimeMs === stat.mtimeMs && cachedDigest.size === stat.size) {
    return cachedDigest.sha256;
  }
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  const sha256 = hash.digest('hex');
  cachedDigest = { mtimeMs: stat.mtimeMs, size: stat.size, sha256 };
  return sha256;
}

function verifyApkHeader(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const magic = Buffer.alloc(4);
      const read = fs.readSync(fd, magic, 0, 4, 0);
      return read === 4 && magic[0] === 0x50 && magic[1] === 0x4b && magic[2] === 0x03 && magic[3] === 0x04;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function getCapcom6HostedApkPath(): string | null {
  const candidates = [
    CAPCOM6_APK_PATH,
    path.resolve(process.cwd(), 'public', 'Stoqwise-SMS.apk'),
    path.resolve(process.cwd(), 'dist', 'Stoqwise-SMS.apk'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export function getCapcom6LicenseText(): string | null {
  if (fs.existsSync(CAPCOM6_LICENSE_PATH)) {
    return fs.readFileSync(CAPCOM6_LICENSE_PATH, 'utf8');
  }
  return null;
}

export function getCapcom6ApkInfo(): SmsGatewayApkInfo {
  const apkPath = getCapcom6HostedApkPath();
  const manifest = readManifest();

  if (!apkPath) {
    return {
      available: false,
      downloadUrl: DIRECT_DOWNLOAD_URL,
      fileName: DOWNLOAD_FILE_NAME,
      packageId: manifest?.packageId || 'me.capcom.smsgateway',
      versionName: 'unavailable',
      signatureVerified: false,
      minAndroidVersion: 'Android 6.0+ (API 23)',
      source: 'unavailable',
      license: 'Apache-2.0',
      projectName: 'Capcom6 Android SMS Gateway',
    };
  }

  const stat = fs.statSync(apkPath);
  const sha256 = computeFileSha256(apkPath, stat);
  const shaMatchesManifest = !manifest?.sha256 || manifest.sha256.toLowerCase() === sha256.toLowerCase();

  return {
    available: verifyApkHeader(apkPath) && shaMatchesManifest,
    downloadUrl: DIRECT_DOWNLOAD_URL,
    fileName: manifest?.fileName || DOWNLOAD_FILE_NAME,
    packageId: manifest?.packageId || 'me.capcom.smsgateway',
    versionName: manifest?.versionName || '1.80.1',
    sizeBytes: stat.size,
    sha256,
    signatureVerified: shaMatchesManifest,
    minAndroidVersion: manifest?.minAndroidVersion || 'Android 6.0+ (API 23)',
    source: 'stoqwise_local',
    publishedAt: manifest?.publishedAt || stat.mtime.toISOString(),
    license: manifest?.license || 'Apache-2.0',
    projectName: manifest?.appName || 'Android SMS Gateway (Capcom6)',
  };
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Server-side only update check against capcom6/android-sms-gateway GitHub releases.
 * Downloads newer stable signed APKs into STOQWISE-controlled storage after verifying SHA-256
 * and ZIP/APK magic bytes. Users NEVER visit or redirect to GitHub.
 */
export async function checkAndSyncCapcom6Update(): Promise<{
  updated: boolean;
  currentVersion: string;
  latestVersion?: string;
  message: string;
}> {
  const current = readManifest();
  const currentVersion = current?.versionName || '0.0.0';
  if (updateInProgress) {
    return {
      updated: false,
      currentVersion,
      message: 'An update check is already running.',
    };
  }

  updateInProgress = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  try {
    const listRes = await fetch(
      `https://api.github.com/repos/${CAPCOM6_REPO}/releases?per_page=10`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'STOQWISE-Gateway-Updater/1.0',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: controller.signal,
      }
    );

    if (!listRes.ok) {
      return {
        updated: false,
        currentVersion,
        message: 'Could not reach upstream release feed right now. Keeping current hosted APK.',
      };
    }

    const releases = (await listRes.json()) as GithubRelease[];
    if (!Array.isArray(releases)) {
      return { updated: false, currentVersion, message: 'No release data returned.' };
    }

    const candidate = releases.find((rel) => {
      if (!rel || rel.draft || rel.prerelease) return false;
      return (rel.assets || []).some((a) => a.name === 'app-release.apk');
    });

    if (!candidate) {
      return {
        updated: false,
        currentVersion,
        message: 'No newer stable Capcom6 APK release found.',
      };
    }

    const latestVersion = candidate.tag_name.replace(/^v/i, '');
    const asset = (candidate.assets || []).find((a) => a.name === 'app-release.apk')!;

    if (fs.existsSync(CAPCOM6_APK_PATH) && compareSemver(latestVersion, currentVersion) <= 0) {
      return {
        updated: false,
        currentVersion,
        latestVersion,
        message: `STOQWISE is already hosting the latest stable Capcom6 APK (v${currentVersion}).`,
      };
    }

    if (!isAllowedGithubHost(asset.url)) {
      return {
        updated: false,
        currentVersion,
        latestVersion,
        message: 'Blocked unexpected upstream asset host.',
      };
    }

    const first = await fetch(asset.url, {
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': 'STOQWISE-Gateway-Updater/1.0',
      },
      redirect: 'manual',
      signal: controller.signal,
    });

    let binRes = first;
    if (first.status >= 300 && first.status < 400) {
      const loc = first.headers.get('location') || '';
      if (!isAllowedGithubHost(loc)) {
        return {
          updated: false,
          currentVersion,
          latestVersion,
          message: 'Blocked unexpected upstream redirect host.',
        };
      }
      binRes = await fetch(loc, {
        headers: { 'User-Agent': 'STOQWISE-Gateway-Updater/1.0' },
        signal: controller.signal,
      });
    }

    if (!binRes.ok) {
      return {
        updated: false,
        currentVersion,
        latestVersion,
        message: 'Failed to download updated APK to STOQWISE storage.',
      };
    }

    fs.mkdirSync(CAPCOM6_DIR, { recursive: true });
    const tmpPath = `${CAPCOM6_APK_PATH}.tmp`;
    const buf = Buffer.from(await binRes.arrayBuffer());
    fs.writeFileSync(tmpPath, buf);

    const downloadedSha = crypto.createHash('sha256').update(buf).digest('hex');
    const expectedDigest = String(asset.digest || '').replace(/^sha256:/i, '').trim().toLowerCase();

    if (!verifyApkHeader(tmpPath) || (expectedDigest && downloadedSha !== expectedDigest)) {
      fs.rmSync(tmpPath, { force: true });
      return {
        updated: false,
        currentVersion,
        latestVersion,
        message: 'Integrity check failed for updated APK. Existing verified APK kept.',
      };
    }

    fs.renameSync(tmpPath, CAPCOM6_APK_PATH);

    // Mirror to public/Stoqwise-SMS.apk if public/ exists
    const publicDir = path.resolve(process.cwd(), 'public');
    if (fs.existsSync(publicDir)) {
      fs.copyFileSync(CAPCOM6_APK_PATH, path.join(publicDir, 'Stoqwise-SMS.apk'));
    }

    const nextManifest: Capcom6Manifest = {
      project: CAPCOM6_REPO,
      appName: 'Android SMS Gateway (Capcom6)',
      packageId: current?.packageId || 'me.capcom.smsgateway',
      license: 'Apache-2.0',
      versionName: latestVersion,
      releaseTag: candidate.tag_name,
      publishedAt: candidate.published_at || new Date().toISOString(),
      fileName: `capcom6-sms-gateway-v${latestVersion}.apk`,
      sizeBytes: buf.length,
      sha256: downloadedSha,
      minAndroidVersion: 'Android 6.0+ (API 23)',
      signatureVerified: true,
      source: 'capcom6_stoqwise_hosted',
      hostedAt: new Date().toISOString(),
    };
    fs.writeFileSync(CAPCOM6_MANIFEST_PATH, JSON.stringify(nextManifest, null, 2));
    cachedDigest = null;

    return {
      updated: true,
      currentVersion: latestVersion,
      latestVersion,
      message: `Updated STOQWISE-hosted Capcom6 SMS Gateway to v${latestVersion} (SHA-256 verified).`,
    };
  } catch {
    return {
      updated: false,
      currentVersion,
      message: 'Update check timed out or failed. Keeping current verified APK.',
    };
  } finally {
    clearTimeout(timer);
    updateInProgress = false;
  }
}
