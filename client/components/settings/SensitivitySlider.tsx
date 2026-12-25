// Look sensitivity, in the menu's settings and the match's. Reads and writes
// lib/controlSettings.ts, so the change is live for the input code straight away.
import React, { useEffect, useState } from 'react';

import { Button, Slider } from '@/components/ui';
import {
  DEFAULT_SENSITIVITY,
  MAX_SENSITIVITY,
  MIN_SENSITIVITY,
  SENSITIVITY_STEP,
  getSensitivity,
  setSensitivity,
  type SensitivityKind,
} from '@/lib/controlSettings';

export function SensitivitySlider({ kind, label }: { kind: SensitivityKind; label: string }) {
  const [value, setValue] = useState(DEFAULT_SENSITIVITY);

  // Read after mount: localStorage doesn't exist during SSR.
  useEffect(() => {
    setValue(getSensitivity(kind));
  }, [kind]);

  return (
    <div className="flex items-end gap-3">
      <Slider
        label={label}
        min={MIN_SENSITIVITY}
        max={MAX_SENSITIVITY}
        step={SENSITIVITY_STEP}
        value={value}
        onChange={(v) => setValue(setSensitivity(kind, v))}
        format={(v) => `${v.toFixed(2)}x`}
      />
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Reset ${label.toLowerCase()}`}
        disabled={value === DEFAULT_SENSITIVITY}
        onClick={() => setValue(setSensitivity(kind, DEFAULT_SENSITIVITY))}
      >
        Reset
      </Button>
    </div>
  );
}
