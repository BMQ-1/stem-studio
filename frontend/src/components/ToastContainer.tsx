import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))] pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 24, scale: 0.96 }
            }
            animate={
              reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 20, scale: 0.96 }
            }
            transition={{ duration: 0.32, ease: [0.23, 1, 0.32, 1] }}
            className="pointer-events-auto flex items-start gap-2.5 p-3 rounded-xl bg-[#111114]/95 backdrop-blur-md border border-white/[0.12] shadow-2xl"
          >
            <div className="mt-0.5 shrink-0">
              {t.variant === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : t.variant === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-400" />
              ) : (
                <Info className="w-4 h-4 text-sky-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-zinc-100 truncate">
                {t.title}
              </div>
              {t.description && (
                <div
                  className="text-[11px] text-zinc-400 mt-0.5"
                  style={{ overflowWrap: 'anywhere' }}
                >
                  {t.description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="btn-tactile p-1 rounded-md text-zinc-500 hover:text-zinc-200 shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};
