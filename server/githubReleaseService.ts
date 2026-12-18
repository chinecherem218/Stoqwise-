import { Readable } from 'stream';
import type { Response } from 'express';

const MAIN_APP_PACKAGE_ID = 'com.stoqwise.app';
const GATEWAY_PACKAGE_ID = 'com.stoqwise.smsgateway';
const MAIN_ASSET_NAME = 'STOQWISE-main-release.apk';
const GATEWAY_ASSET_NAME = 'STOQWISE-sms-gateway-release.apk';
const CHECKSUMS_ASSET_NAME = 'SHA256SUMS.txt';
const REPORT_ASSET_NAME = 'verification-report.txt';
const CACHE_TTL_MS = 60_000;

interface GithubReleaseAsset {
  id: number;
  name: string;
  size: number;
  url: string;
  browser_download_url: string;
  updated_at?: string;
}

interface GithubReleasePayload {
  id: number;
  tag_name: string;
  name?: string;
  draft: boolean;
  prerelease: boolean;
  html_url?: string;
  published_at?: string;
  created_at?: string;
  body?: string;
  assets: GithubReleaseAsset[];
}

export interface GithubVerifiedAppRelease {
  packageId: string;
  assetId: number;
  assetName: string;
  versionName: string;
  versionCode: number;
  apkSizeBytes: number;
  apkSha256?: string;
  signingCertSha256?: string;
  signatureVerified: boolean;
  publishedAt: string;
  releaseTag: string;
  releaseUrl?: string;
  minAndroidVersion?: string;
}

interface GithubReleaseCache {
  repo: string;
  fetchedAt: number;
  releasesByPackage: Record<string, GithubVerifiedAppRelease>;
}

let releaseCache: GithubReleaseCache | null = null;

function getConfiguredGithubRepo(): string | null {
  const raw = (process.env.GITHUB_REPO || 'chinecherem218/Stoqwise-')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!raw || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) {
    return null;
  }
  return raw;
}

function getConfiguredGithubToken(): string | null {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  return token || null;
}

function buildGithubApiHeaders(accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'User-Agent': 'STOQWISE-Platform/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = getConfiguredGithubToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function isAllowedGithubDownloadHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host.endsWith('.githubusercontent.com') ||
      host.endsWith('.github.com') ||
      host.endsWith('.amazonaws.com')
    );
  } catch {
    return false;
  }
}

async function fetchGithubAssetText(asset: GithubReleaseAsset | undefined): Promise<string | null> {
  if (!asset || !asset.url || !isAllowedGithubDownloadHost(asset.url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const first = await fetch(asset.url, {
      headers: buildGithubApiHeaders('application/octet-stream'),
      redirect: 'manual',
      signal: controller.signal,
    });

    if (first.status >= 300 && first.status < 400) {
      const loc = first.headers.get('location') || '';
      if (!isAllowedGithubDownloadHost(loc)) return null;
      const redirected = await fetch(loc, {
        headers: { 'User-Agent': 'STOQWISE-Platform/1.0' },
        signal: controller.signal,
      });
      if (!redirected.ok) return null;
      return await redirected.text();
    }

    if (!first.ok) return null;
    return await first.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseSha256Sums(raw: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!raw) return map;
  for (const line of raw.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      map[match[2].trim()] = match[1].toLowerCase();
    }
  }
  return map;
}

function parseVerificationReport(
  raw: string | null,
  packageId: string,
  tagName: string
): {
  verified: boolean;
  versionName?: string;
  versionCode?: number;
  certSha256?: string;
  minSdk?: number;
} {
  const fallbackVer = tagName.replace(/^(android-)?v/i, '').split('-b')[0] || '1.0.0';
  if (!raw) {
    return { verified: false, versionName: fallbackVer };
  }

  const sectionHeader =
    packageId === MAIN_APP_PACKAGE_ID
      ? '--- 1. STOQWISE Main App (com.stoqwise.app) ---'
      : '--- 2. STOQWISE SMS Gateway (com.stoqwise.smsgateway) ---';

  const startIdx = raw.indexOf(sectionHeader);
  if (startIdx < 0) {
    return { verified: false, versionName: fallbackVer };
  }
  const rest = raw.slice(startIdx + sectionHeader.length);
  const nextIdx = rest.indexOf('\n--- ');
  const section = nextIdx >= 0 ? rest.slice(0, nextIdx) : rest;

  const verified = /\bVerifies\b/i.test(section) && !/DOES NOT VERIFY/i.test(section);
  const certMatch = section.match(/Signer #1 certificate SHA-256 digest:\s*([a-fA-F0-9]{64})/i);
  const verCodeMatch = section.match(/versionCode='(\d+)'/);
  const verNameMatch = section.match(/versionName='([^']+)'/);
  const minSdkMatch = section.match(/sdkVersion:'(\d+)'/);

  return {
    verified,
    versionName: verNameMatch?.[1] || fallbackVer,
    versionCode: verCodeMatch ? Number(verCodeMatch[1]) : undefined,
    certSha256: certMatch?.[1]?.toLowerCase(),
    minSdk: minSdkMatch ? Number(minSdkMatch[1]) : undefined,
  };
}

function parseReleaseNotesFallback(
  body: string | undefined,
  assetName: string
): { apkSha256?: string; certSha256?: string; versionName?: string; versionCode?: number } {
  if (!body) return {};
  const marker = assetName === MAIN_ASSET_NAME ? 'com.stoqwise.app' : 'com.stoqwise.smsgateway';
  const idx = body.indexOf(marker);
  if (idx < 0) return {};
  const slice = body.slice(idx, idx + 900);
  const verMatch = slice.match(/Version:\*\*\s*`?v?([^`\s]+)`?\s*\(versionCode\s*`?(\d+)`?\)/i);
  const shaMatch = slice.match(/APK SHA-256:\*\*\s*`?([a-fA-F0-9]{64})`?/i);
  const certMatch = slice.match(/Signing Certificate SHA-256:\*\*\s*`?([a-fA-F0-9]{64})`?/i);
  return {
    versionName: verMatch?.[1],
    versionCode: verMatch?.[2] ? Number(verMatch[2]) : undefined,
    apkSha256: shaMatch?.[1]?.toLowerCase(),
    certSha256: certMatch?.[1]?.toLowerCase(),
  };
}

async function fetchBestGithubRelease(repo: string): Promise<GithubReleasePayload | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const latestRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: buildGithubApiHeaders('application/vnd.github+json'),
      signal: controller.signal,
    });
    if (latestRes.ok) {
      const latest = (await latestRes.json()) as GithubReleasePayload;
      if (
        latest &&
        !latest.draft &&
        Array.isArray(latest.assets) &&
        latest.assets.some((a) => a.name === MAIN_ASSET_NAME || a.name === GATEWAY_ASSET_NAME)
      ) {
        return latest;
      }
    }

    const listRes = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
      headers: buildGithubApiHeaders('application/vnd.github+json'),
      signal: controller.signal,
    });
    if (!listRes.ok) return null;
    const list = (await listRes.json()) as GithubReleasePayload[];
    if (!Array.isArray(list)) return null;

    return (
      list.find(
        (rel) =>
          rel &&
          !rel.draft &&
          !rel.prerelease &&
          Array.isArray(rel.assets) &&
          rel.assets.some((a) => a.name === MAIN_ASSET_NAME || a.name === GATEWAY_ASSET_NAME)
      ) || null
    );
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getGithubLatestVerifiedReleases(
  forceRefresh = false
): Promise<Record<string, GithubVerifiedAppRelease>> {
  const repo = getConfiguredGithubRepo();
  if (!repo) return {};

  const now = Date.now();
  if (
    !forceRefresh &&
    releaseCache &&
    releaseCache.repo === repo &&
    now - releaseCache.fetchedAt < CACHE_TTL_MS
  ) {
    return releaseCache.releasesByPackage;
  }

  const release = await fetchBestGithubRelease(repo);
  if (!release) {
    releaseCache = { repo, fetchedAt: now, releasesByPackage: {} };
    return {};
  }

  const assetByName = new Map(release.assets.map((a) => [a.name, a]));
  const [sumsRaw, reportRaw] = await Promise.all([
    fetchGithubAssetText(assetByName.get(CHECKSUMS_ASSET_NAME)),
    fetchGithubAssetText(assetByName.get(REPORT_ASSET_NAME)),
  ]);

  const checksums = parseSha256Sums(sumsRaw);
  const publishedAt = release.published_at || release.created_at || new Date().toISOString();
  const mapped: Record<string, GithubVerifiedAppRelease> = {};

  const pairs: Array<{ packageId: string; assetName: string }> = [
    { packageId: MAIN_APP_PACKAGE_ID, assetName: MAIN_ASSET_NAME },
    { packageId: GATEWAY_PACKAGE_ID, assetName: GATEWAY_ASSET_NAME },
  ];

  for (const { packageId, assetName } of pairs) {
    const asset = assetByName.get(assetName);
    if (!asset || asset.size < 50_000) continue;

    const reportInfo = parseVerificationReport(reportRaw, packageId, release.tag_name);
    const notesFallback = parseReleaseNotesFallback(release.body, assetName);
    const apkSha256 = checksums[assetName] || notesFallback.apkSha256;
    const signingCertSha256 = reportInfo.certSha256 || notesFallback.certSha256;

    // Require cryptographic checksum and verified signature report before allowing public download
    const signatureVerified = Boolean(
      reportInfo.verified &&
        apkSha256 &&
        /^[a-f0-9]{64}$/.test(apkSha256) &&
        signingCertSha256 &&
        /^[a-f0-9]{64}$/.test(signingCertSha256)
    );

    if (!signatureVerified) continue;

    mapped[packageId] = {
      packageId,
      assetId: asset.id,
      assetName: asset.name,
      versionName: reportInfo.versionName || notesFallback.versionName || '1.0.0',
      versionCode: reportInfo.versionCode || notesFallback.versionCode || 1,
      apkSizeBytes: asset.size,
      apkSha256,
      signingCertSha256,
      signatureVerified: true,
      publishedAt,
      releaseTag: release.tag_name,
      releaseUrl: release.html_url,
      minAndroidVersion: reportInfo.minSdk ? `Android 7.0+ (API ${reportInfo.minSdk})` : undefined,
    };
  }

  releaseCache = { repo, fetchedAt: now, releasesByPackage: mapped };
  return mapped;
}

export async function streamGithubReleaseApk(
  packageId: string,
  downloadFilename: string,
  res: Response
): Promise<boolean> {
  const repo = getConfiguredGithubRepo();
  if (!repo) return false;

  const releases = await getGithubLatestVerifiedReleases();
  const rel = releases[packageId];
  if (!rel || !rel.signatureVerified) return false;

  const assetApiUrl = `https://api.github.com/repos/${repo}/releases/assets/${rel.assetId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);

  try {
    const first = await fetch(assetApiUrl, {
      headers: buildGithubApiHeaders('application/octet-stream'),
      redirect: 'manual',
      signal: controller.signal,
    });

    let binaryRes: globalThis.Response;
    if (first.status >= 300 && first.status < 400) {
      const location = first.headers.get('location') || '';
      if (!isAllowedGithubDownloadHost(location)) {
        return false;
      }
      // Do NOT forward GitHub Authorization header to redirected storage URL
      binaryRes = await fetch(location, {
        headers: { 'User-Agent': 'STOQWISE-Platform/1.0' },
        signal: controller.signal,
      });
    } else {
      binaryRes = first;
    }

    if (!binaryRes.ok || !binaryRes.body) {
      return false;
    }

    const contentLength = binaryRes.headers.get('content-length') || String(rel.apkSizeBytes);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');

    const nodeStream = Readable.fromWeb(binaryRes.body as any);
    await new Promise<void>((resolve, reject) => {
      nodeStream.on('error', reject);
      res.on('close', resolve);
      res.on('finish', resolve);
      nodeStream.pipe(res);
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function getConfiguredGithubWebUrl(): string {
  const repo = getConfiguredGithubRepo() || 'chinecherem218/Stoqwise-';
  return `https://github.com/${repo}`;
}

export interface GithubMainApkAsset {
  id: number;
  name: string;
  size: number;
  browser_download_url: string;
}

export type ResolveMainApkResult =
  | {
      ok: true;
      repo: string;
      releaseTag: string;
      releaseName: string;
      publishedAt: string;
      assetId: number;
      assetName: string;
      downloadFileName: string;
      sizeBytes: number;
    }
  | {
      ok: false;
      code:
        | 'invalid_repo'
        | 'repo_or_release_not_found'
        | 'no_main_apk'
        | 'rate_limited'
        | 'auth_required'
        | 'network_error';
      status: number;
      message: string;
    };

const EXCLUDED_APK_TOKENS = [
  'sms',
  'gateway',
  'smsgateway',
  'companion',
  'androidtest',
  'unit-test',
  'unittest',
];

function scoreMainApkName(name: string): number {
  const lower = name.trim().toLowerCase();
  if (!lower.endsWith('.apk')) return -1;
  if (EXCLUDED_APK_TOKENS.some((tok) => lower.includes(tok))) return -1;

  if (lower === 'stoqwise-main-release.apk') return 100;
  if (lower === 'stoqwise.apk') return 95;
  if (lower === 'stoqwise-release.apk') return 92;
  if (lower.startsWith('stoqwise-main') && lower.includes('release')) return 90;
  if (lower.startsWith('stoqwise-main')) return 85;
  if (lower.startsWith('stoqwise') && !lower.includes('debug')) return 80;
  if (lower === 'app-release.apk') return 70;
  if (lower.includes('release') && !lower.includes('debug')) return 60;
  if (!lower.includes('debug')) return 50;
  return 20;
}

export function selectMainStoqwiseApkAsset(
  assets: Array<Pick<GithubReleaseAsset, 'id' | 'name' | 'size' | 'browser_download_url'>>
): GithubMainApkAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  let best: GithubMainApkAsset | null = null;
  let bestScore = -1;

  for (const asset of assets) {
    if (!asset || typeof asset.name !== 'string') continue;
    if (typeof asset.size !== 'number' || asset.size < 50_000) continue;
    const score = scoreMainApkName(asset.name);
    if (score > bestScore) {
      bestScore = score;
      best = {
        id: Number(asset.id),
        name: asset.name,
        size: asset.size,
        browser_download_url: String(asset.browser_download_url || ''),
      };
    }
  }

  return best;
}

function sanitizeApkDownloadName(rawName: string): string {
  const cleaned = rawName.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^_+/, '');
  if (!cleaned || !cleaned.toLowerCase().endsWith('.apk')) return 'Stoqwise.apk';
  return cleaned;
}

let latestMainApkCache: { repo: string; fetchedAt: number; result: ResolveMainApkResult } | null = null;
const LATEST_MAIN_APK_CACHE_MS = 10_000;

export async function resolveLatestMainStoqwiseApkRelease(
  forceRefresh = false
): Promise<ResolveMainApkResult> {
  const repo = getConfiguredGithubRepo();
  if (!repo) {
    return {
      ok: false,
      code: 'invalid_repo',
      status: 500,
      message: 'STOQWISE release repository configuration is invalid.',
    };
  }

  const now = Date.now();
  if (
    !forceRefresh &&
    latestMainApkCache &&
    latestMainApkCache.repo === repo &&
    latestMainApkCache.result.ok &&
    now - latestMainApkCache.fetchedAt < LATEST_MAIN_APK_CACHE_MS
  ) {
    return latestMainApkCache.result;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9_000);

  try {
    const candidates: GithubReleasePayload[] = [];
    let latestStatus = 0;

    const latestRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: buildGithubApiHeaders('application/vnd.github+json'),
      signal: controller.signal,
    });
    latestStatus = latestRes.status;

    if (latestRes.ok) {
      const latest = (await latestRes.json()) as GithubReleasePayload;
      if (latest && !latest.draft && !latest.prerelease) {
        candidates.push(latest);
      }
    } else if (latestRes.status === 401) {
      return {
        ok: false,
        code: 'auth_required',
        status: 503,
        message: 'STOQWISE release download is temporarily unavailable because GitHub authentication failed on the server.',
      };
    } else if (latestRes.status === 403) {
      const remaining = latestRes.headers.get('x-ratelimit-remaining');
      return {
        ok: false,
        code: 'rate_limited',
        status: 503,
        message:
          remaining === '0'
            ? 'GitHub release check limit was reached temporarily. Please wait a minute and try again.'
            : 'Access to the STOQWISE GitHub release repository is currently restricted.',
      };
    }

    // If /releases/latest had no usable main APK or returned 404, inspect recent published releases
    const hasMainInLatest =
      candidates.length > 0 && Boolean(selectMainStoqwiseApkAsset(candidates[0].assets || []));

    if (!hasMainInLatest) {
      const listRes = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
        headers: buildGithubApiHeaders('application/vnd.github+json'),
        signal: controller.signal,
      });

      if (listRes.ok) {
        const list = (await listRes.json()) as GithubReleasePayload[];
        if (Array.isArray(list)) {
          for (const rel of list) {
            if (!rel || rel.draft || rel.prerelease) continue;
            if (!candidates.some((c) => c.id === rel.id)) {
              candidates.push(rel);
            }
          }
        }
      } else if (listRes.status === 404 && latestStatus === 404) {
        const hasToken = Boolean(getConfiguredGithubToken());
        return {
          ok: false,
          code: 'repo_or_release_not_found',
          status: 404,
          message: hasToken
            ? 'No published STOQWISE release was found yet on GitHub. Please publish a release containing the main STOQWISE APK.'
            : 'No published STOQWISE release is currently accessible. If the repository is private, add GITHUB_TOKEN on the server or make the repository public with a published release.',
        };
      } else if (listRes.status === 403) {
        return {
          ok: false,
          code: 'rate_limited',
          status: 503,
          message: 'GitHub release check limit was reached temporarily. Please wait a minute and try again.',
        };
      }
    }

    if (candidates.length === 0) {
      return {
        ok: false,
        code: 'repo_or_release_not_found',
        status: 404,
        message: 'No published STOQWISE Android release is available yet. Please check back soon.',
      };
    }

    for (const rel of candidates) {
      const mainAsset = selectMainStoqwiseApkAsset(rel.assets || []);
      if (mainAsset) {
        const result: ResolveMainApkResult = {
          ok: true,
          repo,
          releaseTag: String(rel.tag_name || 'latest'),
          releaseName: String(rel.name || rel.tag_name || 'STOQWISE Release'),
          publishedAt: String(rel.published_at || rel.created_at || new Date().toISOString()),
          assetId: mainAsset.id,
          assetName: mainAsset.name,
          downloadFileName: sanitizeApkDownloadName(mainAsset.name),
          sizeBytes: mainAsset.size,
        };
        latestMainApkCache = { repo, fetchedAt: now, result };
        return result;
      }
    }

    const sawSmsGatewayOnly = candidates.some((rel) =>
      (rel.assets || []).some((a) => {
        const lower = String(a?.name || '').toLowerCase();
        return lower.endsWith('.apk') && (lower.includes('sms') || lower.includes('gateway'));
      })
    );

    return {
      ok: false,
      code: 'no_main_apk',
      status: 404,
      message: sawSmsGatewayOnly
        ? 'The latest GitHub release only contains the SMS Gateway APK. The main STOQWISE Android APK has not been uploaded to this release yet.'
        : 'No valid main STOQWISE Android APK was found in the latest published GitHub release.',
    };
  } catch {
    return {
      ok: false,
      code: 'network_error',
      status: 502,
      message: 'Could not connect to GitHub Releases right now. Please check your connection and try again.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function streamGithubAssetById(
  assetId: number,
  downloadFilename: string,
  expectedSizeBytes: number | undefined,
  res: Response
): Promise<{ ok: boolean; status?: number; message?: string }> {
  const repo = getConfiguredGithubRepo();
  if (!repo) {
    return { ok: false, status: 500, message: 'STOQWISE release repository configuration is invalid.' };
  }
  if (!Number.isSafeInteger(assetId) || assetId <= 0) {
    return { ok: false, status: 400, message: 'Invalid release asset identifier.' };
  }

  const safeName = sanitizeApkDownloadName(downloadFilename);
  const assetApiUrl = `https://api.github.com/repos/${repo}/releases/assets/${assetId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);

  try {
    const first = await fetch(assetApiUrl, {
      headers: buildGithubApiHeaders('application/octet-stream'),
      redirect: 'manual',
      signal: controller.signal,
    });

    let binaryRes: globalThis.Response;
    if (first.status >= 300 && first.status < 400) {
      const location = first.headers.get('location') || '';
      if (!isAllowedGithubDownloadHost(location)) {
        return { ok: false, status: 502, message: 'Blocked unexpected APK download redirect host.' };
      }
      // Never forward GitHub Authorization header to redirected storage hosts
      binaryRes = await fetch(location, {
        headers: { 'User-Agent': 'STOQWISE-Platform/1.0' },
        signal: controller.signal,
      });
    } else {
      binaryRes = first;
    }

    if (!binaryRes.ok || !binaryRes.body) {
      return {
        ok: false,
        status: binaryRes.status === 404 ? 404 : 502,
        message: 'The STOQWISE APK file could not be downloaded from the release server.',
      };
    }

    const contentLength =
      binaryRes.headers.get('content-length') ||
      (expectedSizeBytes && expectedSizeBytes > 0 ? String(expectedSizeBytes) : '');

    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const nodeStream = Readable.fromWeb(binaryRes.body as any);
    await new Promise<void>((resolve, reject) => {
      nodeStream.on('error', reject);
      res.on('close', resolve);
      res.on('finish', resolve);
      nodeStream.pipe(res);
    });
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 502,
      message: 'APK download was interrupted while fetching from GitHub. Please try again.',
    };
  } finally {
    clearTimeout(timer);
  }
}


