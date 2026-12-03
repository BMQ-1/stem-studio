import React from 'react';

interface StereoMeterProps {
  levels: [number, number];
  accent: 'sky' | 'amber' | 'emerald';
  muted?: boolean;
  compact?: boolean;
}

const ACCENT_MAP = {
  sky: 'bg-sky-400',
  amber: 'bg-amber-400',
  emerald: 'bg-emerald-400',
};

export const StereoMeter: React.FC<StereoMeterProps> = ({
  levels,
  accent,
  muted = false,
  compact = false,
}) => {
  const [left, right] = levels;
  const barColor = muted ? 'bg-zinc-600' : ACCENT_MAP[accent];

  return (
    <div
      className={`flex flex-col gap-1 select-none ${compact ? 'w-16' : 'w-24'}`}
      aria-label="Stereo level meter"
    >
      {[left, right].map((val, idx) => {
        const pct = Math.round(Math.max(0, Math.min(1, val)) * 100);
        const isHot = pct > 88 && !muted;
        return (
          <div key={idx} className="flex items-center gap-1.5">
            <span className="text-[9px] font-medium text-zinc-500 w-2 tabular-nums">
              {idx === 0 ? 'L' : 'R'}
            </span>
            <div className="relative h-1.5 flex-1 rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className={`h-full rounded-full ${isHot ? 'bg-rose-500' : barColor}`}
                style={{
                  width: `${pct}%`,
                  transition: 'width 60ms linear',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
