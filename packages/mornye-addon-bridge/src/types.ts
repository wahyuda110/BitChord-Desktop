/**
 * @morbit/mornye-addon-bridge — types for Mornye .sflx extensions, registry sync, and Local Vault.
 */

export const MORNYE_REGISTRY_URL =
  'https://raw.githubusercontent.com/mornyeapp/Mornye-Extension/main/registry.json';
export const MORNYE_UPSTREAM_REPO = 'https://github.com/mornyeapp/Mornye';
export const MORNYE_EXTENSIONS_REPO = 'https://github.com/mornyeapp/Mornye-Extension';

export interface MornyeRegistryEntry {
  id: string;
  name: string;
  display_name: string;
  version: string;
  description: string;
  download_url: string;
  sha256: string;
  icon_url?: string;
  category: string;
  tags: string[];
  updated_at?: string;
  min_app_version?: string;
}

export interface MornyeRegistryDocument {
  version: number;
  updated_at?: string;
  extensions: MornyeRegistryEntry[];
}

export interface MornyeSettingSchema {
  key: string;
  label?: string;
  type?: string;
  default?: unknown;
  description?: string;
  options?: string[];
  secret?: boolean;
}

export interface MornyeQualityOption {
  id: string;
  kind?: string;
  label: string;
  description?: string;
}

export interface MornyeManifest {
  name: string;
  displayName?: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  icon?: string;
  type?: string[];
  minAppVersion?: string;
  requiredRuntimeFeatures?: string[];
  permissions?: {
    network?: string[];
    allowHttp?: boolean;
    storage?: boolean;
    file?: boolean;
  };
  signedSession?: {
    namespace: string;
    baseUrl: string;
    appVersion?: string;
    platform?: string;
    schemeLabel?: string;
    headerPrefix?: string;
    timeWindowSeconds?: number;
    endpoints?: {
      bootstrap?: string;
      challenge?: string;
      exchange?: string;
      refresh?: string;
    };
  };
  qualityOptions?: MornyeQualityOption[];
  settings?: MornyeSettingSchema[];
}

export interface MornyeAddonView {
  id: string;
  displayName: string;
  description: string;
  category: string;
  tags: string[];
  iconUrl: string | null;
  downloadUrl: string;
  latestVersion: string;
  installedVersion: string | null;
  installed: boolean;
  updateAvailable: boolean;
  enabled: boolean;
  status: 'active' | 'disabled' | 'not-installed' | 'error' | 'gateway-auth';
  statusDetail: string | null;
  requiresSignedSession: boolean;
  sessionAuthenticated?: boolean;
  pendingAuthUrl?: string | null;
  supportsDownload: boolean;
  qualityOptions: MornyeQualityOption[];
  settingsSchema: MornyeSettingSchema[];
  settingsValues: Record<string, string>;
}

export interface MornyeSearchTrack {
  id: string;
  addonId: string;
  addonName: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  artworkUrl: string | null;
  isrc: string | null;
  audioQuality: string | null;
  explicit: boolean;
}

export interface MornyeDownloadJob {
  id: string;
  addonId: string;
  addonName: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string | null;
  quality: string;
  status: 'queued' | 'downloading' | 'probing' | 'completed' | 'error';
  progress: number;
  message: string | null;
  authUrl?: string | null;
  vaultTrackId?: string;
  startedAt: number;
}

export interface ProbedAudioSpecs {
  format: string;
  codec: string;
  bitDepth: number | null;
  sampleRateHz: number | null;
  bitrateKbps: number | null;
  channels: number | null;
  durationSec: number | null;
  isLossless: boolean;
  isHiRes: boolean;
}

export interface LocalVaultTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  coverPath: string | null;
  coverUrl: string | null;
  lyricsLrc: string | null;
  format: string;
  codec: string;
  bitDepth: number | null;
  sampleRateHz: number | null;
  bitrateKbps: number | null;
  channels: number | null;
  isLossless: boolean;
  isHiRes: boolean;
  sourceAddonId: string;
  sourceAddonName: string;
  origin?: 'download' | 'scan' | 'import';
  downloadedAt: string;
}

export interface DirectDownloadRequest {
  url: string;
  headers?: Record<string, string>;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  artworkUrl: string | null;
  lyricsLrc: string | null;
  extHint: string;
  sourceId: string;
  sourceName: string;
  qualityLabel: string;
}

export interface MornyeAddonTestResult {
  ok: boolean;
  addonId: string;
  latencyMs: number;
  sampleCount: number;
  detail: string;
}

export interface MornyeStateSnapshot {
  registryUrl: string;
  syncedAt: string | null;
  vaultDir: string;
  scanDirs: string[];
  addons: MornyeAddonView[];
  vault: LocalVaultTrack[];
  jobs: MornyeDownloadJob[];
}

export interface UpstreamSyncStatus {
  syncedAt: string | null;
  mornyeCore: { repo: string; headSha: string | null };
  mornyeExtensions: {
    repo: string;
    registryUrl: string;
    headSha: string | null;
    extensionCount: number;
    updatedAt: string | null;
  };
  bitchordCore: { repo: string; headSha: string | null };
}
