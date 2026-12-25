'use client';

import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STORAGE_KEY = 'reelview_audio_gain';
const PRESETS = [1.0, 1.5, 2.0, 3.0, 4.0];

function applyLocalWebAudioGain(gain: number) {
  try {
    const videos = document.querySelectorAll('video, audio');
    videos.forEach((el: any) => {
      if (el.__rvGainNode) {
        try { el.__rvGainNode.gain.value = gain; } catch {}
        try { if (el.__rvAudioCtx?.state === 'suspended') el.__rvAudioCtx.resume(); } catch {}
        return;
      }
      if (gain <= 1.01) return;
      try {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        if (!AC) return;
        const ctx = (window as any).__rvSharedAudioCtx || ((window as any).__rvSharedAudioCtx = new AC());
        const src = ctx.createMediaElementSource(el);
        const gainNode = ctx.createGain();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -6;
        comp.knee.value = 18;
        comp.ratio.value = 12;
        comp.attack.value = 0.003;
        comp.release.value = 0.2;
        gainNode.gain.value = gain;
        src.connect(gainNode);
        gainNode.connect(comp);
        comp.connect(ctx.destination);
        el.__rvAudioCtx = ctx;
        el.__rvGainNode = gainNode;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      } catch {}
    });
  } catch {}
}

async function applyAudioGain(gain: number) {
  const clamped = Math.max(1.0, Math.min(4.0, Number(gain) || 1.0));
  const w = window as any;

  // 1. Electron PC client (injects into all frames including cross-origin iframes)
  if (w.electronDownload?.setAudioGain) {
    try {
      await w.electronDownload.setAudioGain(clamped);
    } catch {}
  }

  // 2. Android Capacitor native LoudnessEnhancer (boosts WebView + iframes)
  const capAudioBoost = w.Capacitor?.Plugins?.AudioBoost;
  if (capAudioBoost?.setGain) {
    try {
      await capAudioBoost.setGain({ gain: clamped });
    } catch {}
  }

  // 3. Local document <video>/<audio> fallback (browser / DirectStreamPlayer)
  applyLocalWebAudioGain(clamped);
}

export function AudioBoostControl() {
  const [open, setOpen] = useState(false);
  const [gain, setGain] = useState<number>(() => {
    try {
      const saved = parseFloat(window.localStorage.getItem(STORAGE_KEY) || '1');
      if (!Number.isNaN(saved) && saved >= 1.0 && saved <= 4.0) return saved;
    } catch {}
    return 1.0;
  });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(gain));
    } catch {}
    applyAudioGain(gain);
  }, [gain]);

  // Reset native enhancer / Electron gain when leaving Watch page
  useEffect(() => {
    return () => {
      const w = window as any;
      if (w.Capacitor?.Plugins?.AudioBoost?.setGain) {
        w.Capacitor.Plugins.AudioBoost.setGain({ gain: 1.0 }).catch(() => {});
      }
      if (w.electronDownload?.setAudioGain) {
        w.electronDownload.setAudioGain(1.0).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const pct = Math.round(gain * 100);
  const boosted = gain > 1.01;

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        className={`h-8 sm:h-9 px-2 gap-1 text-xs font-semibold transition-colors ${
          boosted
            ? 'border-amber-500/80 bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
            : 'bg-black/50 text-white hover:bg-white/15'
        }`}
        title="Volume Gain Booster (100% - 400%)"
      >
        <Volume2 className={`h-3.5 w-3.5 ${boosted ? '' : 'opacity-80'}`} />
        <span>{pct}%</span>
      </Button>

      {open && (
        <div className="absolute right-0 mt-2 w-56 rounded-lg border border-white/15 bg-zinc-950/95 p-3 shadow-xl backdrop-blur-md z-50 text-white">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold tracking-wide uppercase text-zinc-300">
              Volume Boost
            </span>
            <span className={`text-xs font-bold ${boosted ? 'text-amber-400' : 'text-zinc-400'}`}>
              {pct}%
            </span>
          </div>

          <input
            type="range"
            min={100}
            max={400}
            step={10}
            value={pct}
            onChange={(e) => setGain(Number(e.target.value) / 100)}
            className="w-full accent-amber-500 cursor-pointer"
          />

          <div className="flex items-center justify-between gap-1 mt-2">
            {PRESETS.map((p) => {
              const pPct = Math.round(p * 100);
              const active = Math.abs(gain - p) < 0.05;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setGain(p)}
                  className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-amber-500 text-black font-bold'
                      : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                  }`}
                >
                  {pPct}%
                </button>
              );
            })}
          </div>

          {boosted && (
            <button
              type="button"
              onClick={() => setGain(1.0)}
              className="mt-2 w-full flex items-center justify-center gap-1 rounded bg-white/10 hover:bg-white/20 py-1 text-[11px] text-zinc-300"
            >
              <VolumeX className="h-3 w-3" />
              Reset to 100%
            </button>
          )}
        </div>
      )}
    </div>
  );
}
