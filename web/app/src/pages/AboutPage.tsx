import {
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Radio,
  RefreshCw,
  SlidersHorizontal,
  AlertCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { LogoMark } from '@/components/icons/LogoMark';
import { checkDesktopUpdate, type UpdateCheckResult } from '@/lib/updateChecker';
import {
  APP_VERSION,
  DESKTOP_GITHUB_REPO,
  DESKTOP_GITHUB_URL,
  DESKTOP_RELEASES_URL,
  OFFICIAL_GITHUB_REPO,
  OFFICIAL_GITHUB_URL,
} from '@/version';

const AUTO_CHECK_INTERVAL_MS = 10 * 60_000;

/**
 * About BitChord Desktop — upstream & desktop GitHub links, real-time GitHub update checker,
 * Lossless Addons, Offline Library, and custom 10-Band Studio EQ overview.
 */
export default function AboutPage() {
  const [checking, setChecking] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateCheckResult | null>(null);

  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const result = await checkDesktopUpdate(APP_VERSION);
      setUpdateState(result);
    } finally {
      setChecking(false);
    }
  }, []);

  // Automatic real-time update check when About opens and periodically while open.
  useEffect(() => {
    void runCheck();
    const timer = window.setInterval(() => {
      void runCheck();
    }, AUTO_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [runCheck]);

  const checkedLabel = updateState
    ? new Date(updateState.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : null;

  return (
    <div className="mx-auto max-w-[920px] px-(--body-gutter) pb-10">
      <PageHeader title="About BitChord" />

      {/* Hero Card */}
      <section className="card-glass flex flex-col items-start gap-5 rounded-2xl p-6 sm:flex-row sm:items-center">
        <LogoMark badge size={64} playing />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-title-1-emphasized text-primary">BitChord</h2>
            <span className="rounded-full border border-white/18 bg-white/[0.09] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
              v{APP_VERSION}
            </span>
          </div>
          <p className="mt-1 type-title-3-emphasized text-primary">
            BitChord Desktop for Windows
          </p>
          <p className="mt-1.5 max-w-[640px] type-callout text-secondary">
            Windows desktop port of BitChord featuring Refractive Liquid Glass UI, YouTube Music &amp; Spotify playback, BitChord Lossless Addons &amp; Spine JS Modules, Offline FLAC Library Downloads &amp; Local Music scanning, synced floating lyrics, and a custom 32-bit float 10-Band Studio EQ.
          </p>

          {/* Official & Desktop GitHub Repositories */}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <a
              href={DESKTOP_GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="btn-primary h-8.5 px-3.5 text-[12px]"
            >
              <span>Desktop GitHub ({DESKTOP_GITHUB_REPO})</span>
              <ArrowUpRight size={13} />
            </a>
            <a
              href={OFFICIAL_GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="btn-glass h-8.5 px-3.5 text-[12px]"
            >
              <span>Official BitChord ({OFFICIAL_GITHUB_REPO})</span>
              <ArrowUpRight size={13} />
            </a>
          </div>
        </div>
      </section>

      {/* Real-Time GitHub Update Checker */}
      <section className="card-glass mt-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <RefreshCw size={15} className={`text-key ${checking ? 'animate-spin' : ''}`} />
              <h3 className="type-body-emphasized text-primary">Software Updates</h3>
              <span className="rounded-md bg-white/[0.07] px-2 py-0.5 font-mono text-[10.5px] text-secondary">
                {DESKTOP_GITHUB_REPO}
              </span>
            </div>
            <p className="mt-1 type-callout text-secondary">
              Checks GitHub releases in real time against{' '}
              <a
                href={DESKTOP_RELEASES_URL}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-primary hover:underline"
              >
                github.com/{DESKTOP_GITHUB_REPO}
              </a>
              .
            </p>
          </div>
          <button
            type="button"
            disabled={checking}
            onClick={() => void runCheck()}
            className="btn-glass h-9 px-3.5 text-[12.5px] disabled:opacity-55"
          >
            <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
            <span>{checking ? 'Checking…' : 'Check for Updates'}</span>
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
          {checking && !updateState ? (
            <p className="type-callout text-secondary">Checking latest release on GitHub…</p>
          ) : updateState?.status === 'update-available' ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[#4ade80]">
                  <Download size={15} />
                  <span className="type-body-emphasized">
                    Update available: v{updateState.latestVersion}
                  </span>
                </div>
                <p className="mt-0.5 type-caption-2 text-secondary">
                  Current version v{updateState.currentVersion}
                  {checkedLabel ? ` · Checked at ${checkedLabel}` : ''}
                </p>
                {updateState.notes && (
                  <p className="mt-1.5 line-clamp-2 type-caption-2 text-secondary">{updateState.notes}</p>
                )}
              </div>
              <a
                href={updateState.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-primary h-9 shrink-0 px-4 text-[12.5px]"
              >
                <Download size={14} />
                <span>Download Update</span>
                <ArrowUpRight size={13} />
              </a>
            </div>
          ) : updateState?.status === 'up-to-date' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#4ade80]">
                <CheckCircle2 size={15} />
                <span className="type-callout-medium text-primary">
                  BitChord Desktop is up to date (v{updateState.currentVersion})
                </span>
              </div>
              <div className="flex items-center gap-3 type-caption-2 text-secondary">
                {checkedLabel && <span>Checked {checkedLabel}</span>}
                <a
                  href={updateState.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  <span>Releases</span>
                  <ArrowUpRight size={12} />
                </a>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-secondary">
                <AlertCircle size={15} className="text-[#fbbf24]" />
                <span className="type-callout">
                  Could not check for updates right now{updateState?.errorMessage ? ` (${updateState.errorMessage})` : ''}.
                </span>
              </div>
              <a
                href={DESKTOP_RELEASES_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 type-caption-2 font-medium text-primary hover:underline"
              >
                <span>Open GitHub Releases</span>
                <ArrowUpRight size={12} />
              </a>
            </div>
          )}
        </div>
      </section>

      {/* Core Engine Cards */}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section className="card-glass rounded-2xl p-5">
          <div className="flex items-center gap-2 text-primary">
            <Radio size={16} className="text-key" />
            <h3 className="type-body-emphasized">BitChord Lossless Addons</h3>
          </div>
          <p className="mt-2 type-callout text-secondary">
            Supports Android-compatible BitChord HTTP Addons (with optional API Key / Bearer Token) and Spine JS Module indexes — powering both real-time lossless streaming and native downloads.
          </p>
        </section>

        <section className="card-glass rounded-2xl p-5">
          <div className="flex items-center gap-2 text-primary">
            <HardDrive size={16} className="text-primary" />
            <h3 className="type-body-emphasized">Library: Downloads &amp; Local Music</h3>
          </div>
          <p className="mt-2 type-callout text-secondary">
            Saves CMAF DASH/HLS &amp; direct streams as genuine seekable <code>.flac</code>, <code>.m4a</code>, or <code>.opus</code> files with cover art and synced <code>.lrc</code> lyrics, plus recursive scanning of your local music folders.
          </p>
        </section>
      </div>

      {/* Custom Studio EQ & Unified Audio DSP Card */}
      <section className="card-glass mt-4 rounded-2xl p-5">
        <div className="flex items-center gap-2 text-primary">
          <SlidersHorizontal size={16} className="text-key" />
          <h3 className="type-body-emphasized text-primary">Custom 10-Band Studio EQ &amp; Unified DSP Pipeline</h3>
        </div>
        <p className="mt-1.5 type-callout text-secondary">
          Desktop-exclusive Studio EQ with an interactive real-time draggable frequency response spline curve, live FFT spectrum analyzer, Bass / Treble / StereoX rotary controls, and 16 studio + custom user presets. Both local library files and live streams route through one 32-bit float Web Audio DSP bus with Auto-Headroom Preamp and Anti-Clipping Brickwall Limiter (-1.0 dBFS).
        </p>
        <div className="mt-3 flex items-center gap-2 type-caption-2 text-tertiary">
          <Cpu size={13} />
          <span>
            Built on the open-source{' '}
            <a href={OFFICIAL_GITHUB_URL} target="_blank" rel="noreferrer" className="text-secondary hover:underline">
              BitChord
            </a>{' '}
            project (GPL-3.0) · Windows Desktop Edition maintained at{' '}
            <a href={DESKTOP_GITHUB_URL} target="_blank" rel="noreferrer" className="text-secondary hover:underline">
              {DESKTOP_GITHUB_REPO}
            </a>
          </span>
        </div>
      </section>
    </div>
  );
}
