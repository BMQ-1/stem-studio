import React from 'react';
import { motion } from 'motion/react';
import { ArrowLeftRight, Cpu, Library, SlidersHorizontal } from 'lucide-react';
import type { AppTab, HealthInfo, StressMode } from '../types';

interface HeaderBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  modelsCount: number;
  health: HealthInfo | null;
  stressMode: StressMode;
  onExitStress: () => void;
  reduceMotion: boolean | null;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  activeTab,
  onSelectTab,
  modelsCount,
  health,
  stressMode,
  onExitStress,
  reduceMotion,
}) => {
  const navTabs = [
    { id: 'studio' as const, label: 'Studio', icon: SlidersHorizontal },
    {
      id: 'library' as const,
      label: `Models (${modelsCount || 169})`,
      icon: Library,
    },
    { id: 'compare' as const, label: 'Compare', icon: ArrowLeftRight },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#09090B]/85 backdrop-blur-md">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
        {/* Brand + App Navigation */}
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <button
            type="button"
            onClick={() => onSelectTab('studio')}
            className="flex items-center gap-2.5 shrink-0 text-left group"
          >
            <img
              src="/icon.png"
              alt="Stem Studio"
              className="w-7 h-7 rounded-lg shrink-0"
            />
            <span className="text-sm font-semibold tracking-tight text-zinc-100 group-hover:text-white transition-colors">
              Stem Studio
            </span>
          </button>

          <nav
            aria-label="Primary"
            className="relative inline-flex items-center p-0.5 rounded-lg bg-[#111114] border border-white/[0.08]"
          >
            {navTabs.map((tab) => {
              const active = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors duration-150 whitespace-nowrap ${
                    active
                      ? 'text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="app-nav-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', duration: 0.32, bounce: 0 }
                      }
                      className="absolute inset-0 rounded-md bg-white/[0.10] border border-white/[0.08] -z-10"
                    />
                  )}
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right Telemetry: Conditional Stress Pill + GPU Hardware Pill */}
        <div className="flex items-center gap-2 shrink-0">
          {stressMode !== 'normal' && (
            <button
              type="button"
              onClick={onExitStress}
              title="Click or press Shift+B to exit break-ui stress mode"
              className="btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-[11px] font-medium text-amber-300"
            >
              <span>Stress: {stressMode}</span>
              <span className="text-amber-400/70">· Shift+B</span>
            </button>
          )}

          <div
            className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#111114] border border-white/[0.08] text-[11px]"
            title={
              health
                ? `GPU: ${health.gpu} | Device: ${health.device ?? (health.cuda ? 'cuda' : 'cpu')} | FFmpeg: ${health.ffmpeg}`
                : 'Checking hardware…'
            }
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                health?.cuda
                  ? 'bg-emerald-400'
                  : health?.mps
                    ? 'bg-sky-400'
                    : 'bg-amber-400'
              }`}
            />
            <Cpu className="w-3 h-3 text-zinc-400 shrink-0" />
            <span className="text-zinc-300 font-medium max-w-[200px] truncate">
              {health ? health.gpu || 'CPU Mode' : 'Connecting…'}
            </span>
            {health?.cuda ? (
              <span className="text-[10px] text-emerald-400 font-semibold uppercase tracking-wider">
                CUDA
              </span>
            ) : health?.mps ? (
              <span className="text-[10px] text-sky-400 font-semibold uppercase tracking-wider">
                MPS
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
};
