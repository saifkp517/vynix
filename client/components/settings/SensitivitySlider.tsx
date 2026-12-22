// Touch-friendly look-sensitivity slider shared by the lobby settings modal and
// the in-match touch panel. Reads/writes lib/controlSettings.ts, so the change
// is live for the input code straight away.
import React, { useEffect, useState } from 'react';
import {
  DEFAULT_SENSITIVITY,
  MAX_SENSITIVITY,
  MIN_SENSITIVITY,
  SENSITIVITY_STEP,
  getSensitivity,
  setSensitivity,
  type SensitivityKind,
} from '@/lib/controlSettings';

/** `roomy`: the menu's version, with full-size touch targets. */
export function SensitivitySlider({ kind, label, roomy }: { kind: SensitivityKind; label: string; roomy?: boolean }) {
  const [value, setValue] = useState(DEFAULT_SENSITIVITY);

  // Read after mount: localStorage doesn't exist during SSR.
  useEffect(() => {
    setValue(getSensitivity(kind));
  }, [kind]);

  const fill = ((value - MIN_SENSITIVITY) / (MAX_SENSITIVITY - MIN_SENSITIVITY)) * 100;

  return (
    <div className={roomy ? "px-1 py-3 short:py-0.5" : "px-6 py-3"}>
      <div className="flex items-baseline justify-between mb-2">
        <label htmlFor={`sens-${kind}`} className="text-sm text-white font-medium">
          {label}
        </label>
        <span className="text-sm tabular-nums text-emerald-300 font-mono">{value.toFixed(2)}x</span>
      </div>
      <input
        id={`sens-${kind}`}
        type="range"
        min={MIN_SENSITIVITY}
        max={MAX_SENSITIVITY}
        step={SENSITIVITY_STEP}
        value={value}
        onChange={(e) => setValue(setSensitivity(kind, Number(e.target.value)))}
        className={`sens-range w-full cursor-pointer appearance-none bg-transparent ${roomy ? "h-11" : "h-8"}`}
        style={{
          touchAction: 'pan-y',
          background: `linear-gradient(to right, rgb(52 211 153) ${fill}%, rgba(255,255,255,0.15) ${fill}%) center / 100% 6px no-repeat`,
        }}
      />
      <div className="flex justify-between text-[10px] text-neutral-500 mt-1">
        <span>{MIN_SENSITIVITY}x</span>
        <button
          type="button"
          className={`text-neutral-400 underline-offset-2 hover:underline ${roomy ? "min-h-11 min-w-11 text-xs short:min-h-9" : ""}`}
          onClick={() => setValue(setSensitivity(kind, DEFAULT_SENSITIVITY))}
        >
          reset
        </button>
        <span>{MAX_SENSITIVITY}x</span>
      </div>
      <style>{`
        .sens-range::-webkit-slider-thumb { -webkit-appearance: none; width: 28px; height: 28px; border-radius: 9999px; background: #fff; border: 3px solid rgb(52 211 153); box-shadow: 0 2px 8px rgba(0,0,0,.5); }
        .sens-range::-moz-range-thumb { width: 24px; height: 24px; border-radius: 9999px; background: #fff; border: 3px solid rgb(52 211 153); }
        .sens-range::-webkit-slider-runnable-track { background: transparent; }
        .sens-range::-moz-range-track { background: transparent; }
      `}</style>
    </div>
  );
}
