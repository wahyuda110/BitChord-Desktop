import { PageHeader } from '@/components/PageHeader';
import { AudioInfoPanel } from '@/shell/AudioInfoPanel';
import { EqualizerPanel } from '@/shell/EqualizerPanel';

/**
 * Full-width Studio EQ & Live Audio Signal Inspector workspace.
 */
export default function EqualizerPage() {
  return (
    <div className="mx-auto max-w-[1060px] px-(--body-gutter) pb-10">
      <PageHeader title="Equalizer" />

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.85fr)]">
        <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
          <EqualizerPanel expanded />
        </section>

        <section className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]">
          <div className="border-b border-white/8 px-4 py-3.5">
            <h2 className="type-body-emphasized text-primary">Audio Signal</h2>
            <p className="type-caption-2 text-secondary">Real-time codec &amp; DSP pipeline telemetry</p>
          </div>
          <AudioInfoPanel />
        </section>
      </div>
    </div>
  );
}
