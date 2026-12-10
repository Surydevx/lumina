'use client';

import { useEffect, useState } from 'react';
import { Check, Palette } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MODERN_PALETTE_SWATCHES } from '@/types/domain';

interface ModernColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  align?: 'center' | 'right';
  dockedMobile?: boolean;
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = lig - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function hexToHue(hex: string): number {
  const clean = hex.replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 50;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}

const TONE_PRESETS: ReadonlyArray<{ label: string; s: number; l: number }> = [
  { label: 'Pastel', s: 88, l: 74 },
  { label: 'Vivid', s: 92, l: 62 },
  { label: 'Deep', s: 82, l: 48 },
];

export function ModernColorPicker({
  value,
  onChange,
  align = 'center',
  dockedMobile = false,
}: ModernColorPickerProps) {
  const [open, setOpen] = useState(false);
  const [hue, setHue] = useState(() => hexToHue(value));
  const [toneIdx, setToneIdx] = useState(1);
  const [hexDraft, setHexDraft] = useState(value);

  useEffect(() => {
    setHexDraft(value);
  }, [value]);

  const applyHueTone = (nextHue: number, nextToneIdx: number) => {
    setHue(nextHue);
    setToneIdx(nextToneIdx);
    const tone = TONE_PRESETS[nextToneIdx] ?? TONE_PRESETS[1];
    const hex = hslToHex(nextHue, tone.s, tone.l);
    setHexDraft(hex);
    onChange(hex);
  };

  const commitHexDraft = () => {
    const cleaned = hexDraft.trim().startsWith('#')
      ? hexDraft.trim()
      : `#${hexDraft.trim()}`;
    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
      setHue(hexToHue(cleaned));
      onChange(cleaned.toLowerCase());
    } else {
      setHexDraft(value);
    }
  };

  return (
    <div
      className="relative flex items-center"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        title="Modern Color Picker"
        aria-label="Open custom color picker"
        onClick={() => setOpen((p) => !p)}
        className={cn(
          'flex h-5 w-5 items-center justify-center rounded-full border border-zinc-600/80 transition-all duration-150 hover:scale-110 active:scale-95',
          open && 'ring-2 ring-sky-400',
        )}
        style={{
          background:
            'conic-gradient(from 0deg, #f87171, #fde047, #4ade80, #38bdf8, #c084fc, #f472b6, #f87171)',
        }}
      >
        <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-zinc-950/90 text-zinc-200">
          <Palette className="h-2.5 w-2.5" />
        </span>
      </button>

      {open && (
        <div
          className={cn(
            'z-50 rounded-2xl border border-zinc-800 bg-zinc-950/98 p-3 text-zinc-100 shadow-[0_18px_50px_rgba(0,0,0,0.8)] backdrop-blur-xl animate-in fade-in-0 zoom-in-95 slide-in-from-bottom-1 duration-150',
            dockedMobile
              ? 'fixed inset-x-4 bottom-[152px] mx-auto w-64 max-w-[calc(100vw-2rem)]'
              : cn(
                  'absolute bottom-[calc(100%+10px)] w-56',
                  align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2',
                ),
          )}
        >
          {/* 12 Modern Curated Swatches */}
          <div className="grid grid-cols-6 gap-2">
            {MODERN_PALETTE_SWATCHES.map((hex) => {
              const selected = hex.toLowerCase() === value.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Color ${hex}`}
                  onClick={() => {
                    onChange(hex);
                    setHue(hexToHue(hex));
                    setHexDraft(hex);
                    setOpen(false);
                  }}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    'flex h-6 w-6 items-center justify-center rounded-full border border-black/30 transition-transform duration-150 hover:scale-115 active:scale-95',
                    selected && 'ring-2 ring-white ring-offset-2 ring-offset-zinc-950',
                  )}
                >
                  {selected && <Check className="h-3 w-3 text-zinc-950" />}
                </button>
              );
            })}
          </div>

          {/* Interactive Rainbow Hue Spectrum Slider */}
          <div className="mt-3 space-y-2">
            <input
              type="range"
              min={0}
              max={359}
              value={hue}
              aria-label="Hue spectrum"
              onChange={(e) => applyHueTone(Number(e.target.value), toneIdx)}
              className="h-2.5 w-full cursor-pointer appearance-none rounded-full outline-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-zinc-950 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow"
              style={{
                background:
                  'linear-gradient(to right, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ec4899, #ef4444)',
              }}
            />

            {/* Tone Chips */}
            <div className="grid grid-cols-3 gap-1">
              {TONE_PRESETS.map((tone, idx) => (
                <button
                  key={tone.label}
                  type="button"
                  onClick={() => applyHueTone(hue, idx)}
                  className={cn(
                    'rounded-md py-1 text-[10px] font-medium transition-colors',
                    toneIdx === idx
                      ? 'bg-zinc-200 text-zinc-950'
                      : 'bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200',
                  )}
                >
                  {tone.label}
                </button>
              ))}
            </div>

            {/* Live Hex Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitHexDraft();
                setOpen(false);
              }}
              className="flex items-center gap-2 pt-0.5"
            >
              <span
                className="h-6 w-6 shrink-0 rounded-md border border-zinc-700"
                style={{ backgroundColor: value }}
              />
              <input
                type="text"
                value={hexDraft}
                onChange={(e) => setHexDraft(e.target.value)}
                onBlur={commitHexDraft}
                aria-label="Hex color code"
                className="h-6 flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 font-mono text-[11px] uppercase text-zinc-100 focus:border-sky-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  commitHexDraft();
                  setOpen(false);
                }}
                className="rounded-md bg-zinc-800 px-2 py-1 text-[10px] font-medium text-zinc-100 hover:bg-zinc-700"
              >
                Done
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}