import { getBridge } from '@/extension/bridge';
import {
  APP_VERSION,
  DESKTOP_GITHUB_OWNER,
  DESKTOP_GITHUB_REPO,
  DESKTOP_RELEASES_URL,
} from '@/version';

export interface UpdateCheckResult {
  status: 'up-to-date' | 'update-available' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string;
  releaseName: string | null;
  publishedAt: string | null;
  notes: string | null;
  errorMessage: string | null;
  checkedAt: number;
}

export function parseSemver(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  const parts = cleaned.split('.');
  if (parts.length < 2 || parts.length > 3) return null;
  const major = Number.parseInt(parts[0] ?? '', 10);
  const minor = Number.parseInt(parts[1] ?? '', 10);
  const patch = parts.length === 3 ? Number.parseInt(parts[2] ?? '', 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
  if (major < 0 || minor < 0 || patch < 0) return null;
  return [major, minor, patch];
}

export function isNewerVersion(current: string, candidate: string): boolean {
  const a = parseSemver(current);
  const b = parseSemver(candidate);
  if (!a || !b) return false;
  if (b[0] !== a[0]) return b[0] > a[0];
  if (b[1] !== a[1]) return b[1] > a[1];
  return b[2] > a[2];
}

async function fetchJsonNoCache(url: string): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'Cache-Control': 'no-cache',
    'User-Agent': `BitChord-Desktop/v${APP_VERSION}`,
  };

  const bridge = getBridge();
  if (bridge) {
    try {
      const res = await bridge.call('addon.fetch', { url, method: 'GET', headers });
      let data: unknown = null;
      try {
        data = JSON.parse(res.body);
      } catch {
        data = null;
      }
      return { status: res.status, data };
    } catch {
      // Fall through to direct browser fetch
    }
  }

  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

/**
 * Checks GitHub Releases in real time against the user's BitChord Desktop repository.
 * Falls back to `main/web/desktop/package.json` if no published release exists yet.
 */
export async function checkDesktopUpdate(currentVersion = APP_VERSION): Promise<UpdateCheckResult> {
  const checkedAt = Date.now();
  const latestReleaseApi = `https://api.github.com/repos/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/releases/latest`;
  const rawPkgUrl = `https://raw.githubusercontent.com/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/main/web/desktop/package.json`;

  try {
    const rel = await fetchJsonNoCache(latestReleaseApi);
    if (rel.status >= 200 && rel.status < 300 && rel.data && typeof rel.data === 'object') {
      const obj = rel.data as {
        tag_name?: string;
        name?: string;
        html_url?: string;
        published_at?: string;
        body?: string;
      };
      const tag = (obj.tag_name ?? '').trim();
      const normalized = tag.replace(/^v/i, '') || null;
      if (normalized && parseSemver(normalized)) {
        const updateAvailable = isNewerVersion(currentVersion, normalized);
        return {
          status: updateAvailable ? 'update-available' : 'up-to-date',
          currentVersion,
          latestVersion: normalized,
          releaseUrl: obj.html_url || DESKTOP_RELEASES_URL,
          releaseName: obj.name?.trim() || `v${normalized}`,
          publishedAt: obj.published_at ?? null,
          notes: obj.body ? obj.body.trim().slice(0, 420) : null,
          errorMessage: null,
          checkedAt,
        };
      }
    }

    // Fallback: check package.json version on main branch when no release has been tagged yet.
    if (rel.status === 404) {
      const pkg = await fetchJsonNoCache(rawPkgUrl);
      if (pkg.status >= 200 && pkg.status < 300 && pkg.data && typeof pkg.data === 'object') {
        const ver = String((pkg.data as { version?: string }).version ?? '').trim();
        if (ver && parseSemver(ver)) {
          const updateAvailable = isNewerVersion(currentVersion, ver);
          return {
            status: updateAvailable ? 'update-available' : 'up-to-date',
            currentVersion,
            latestVersion: ver,
            releaseUrl: DESKTOP_RELEASES_URL,
            releaseName: `v${ver}`,
            publishedAt: null,
            notes: null,
            errorMessage: null,
            checkedAt,
          };
        }
      }
    }

    return {
      status: 'error',
      currentVersion,
      latestVersion: null,
      releaseUrl: DESKTOP_RELEASES_URL,
      releaseName: null,
      publishedAt: null,
      notes: null,
      errorMessage: `GitHub API returned HTTP ${rel.status}`,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      currentVersion,
      latestVersion: null,
      releaseUrl: DESKTOP_RELEASES_URL,
      releaseName: null,
      publishedAt: null,
      notes: null,
      errorMessage: err instanceof Error ? err.message : 'Unable to reach GitHub',
      checkedAt,
    };
  }
}
