"use client";

import { useEffect, useState, type ReactNode } from "react";
import * as Tabs from "@radix-ui/react-tabs";

import { Screen } from "@/components/menu/Frame";
import { Button, SegmentedControl } from "@/components/ui";
import { useIsTouch } from "@/hooks/useIsTouch";
import {
  MIN_GRAPHICS_LEVEL,
  MAX_GRAPHICS_LEVEL,
  MAX_TOUCH_GRAPHICS_LEVEL,
  DEFAULT_GRAPHICS_LEVEL,
  getGraphicsLevel,
  setGraphicsLevel,
  getDistanceScale,
  RESOLUTION_STEPS,
  DEFAULT_RESOLUTION,
  getRenderResolution,
  setRenderResolution,
  getAntialias,
  setAntialias,
} from "@/lib/graphicsSettings";
import { SensitivitySlider } from "./SensitivitySlider";

const QUALITY_PRESET_NAMES = ["Very Low", "Low", "Medium", "High", "Ultra"];

const QUALITY = QUALITY_PRESET_NAMES.map((label, i) => ({ value: MIN_GRAPHICS_LEVEL + i, label }));
const TOUCH_QUALITY = QUALITY.filter(({ value }) => value <= MAX_TOUCH_GRAPHICS_LEVEL);
const RESOLUTIONS = RESOLUTION_STEPS.map((r) => ({ value: r, label: `${Math.round(r * 100)}%` }));
const ON_OFF = [
  { value: 0, label: "Off" },
  { value: 1, label: "On" },
] as const;

const TAB = "min-h-11 flex-1 cursor-pointer rounded-[4px] text-sm text-moon-mute moon-focus hover:text-moon-white data-[state=active]:bg-moon-white/10 data-[state=active]:font-medium data-[state=active]:text-moon-white";

export function SettingsScreen({ onDone }: { onDone: () => void }) {
  // Sideways the tabs go down the side, to spare height: up and down arrows then.
  const [sideways, setSideways] = useState(false);
  useEffect(() => setSideways(window.matchMedia("(max-height: 500px)").matches), []);

  return (
    <Screen
      title="Settings"
      bar={
        <Button onClick={onDone} className="flex-1">Done</Button>
      }
    >
      <Tabs.Root defaultValue="graphics" orientation={sideways ? "vertical" : "horizontal"} className="w-full max-w-xl rounded-moon border border-moon-line bg-moon-raised/95 p-5 short:flex short:max-w-3xl short:gap-3 short:p-2">
        <h2 className="mb-3 font-game text-lg leading-tight short:hidden">Settings</h2>
        <Tabs.List aria-label="Settings" className="flex gap-0.5 rounded-moon border border-moon-slate bg-moon-night/70 p-0.5 short:w-24 short:shrink-0 short:flex-col short:self-start">
          <Tabs.Trigger value="graphics" className={TAB}>Graphics</Tabs.Trigger>
          <Tabs.Trigger value="controls" className={TAB}>Controls</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="graphics" className="min-w-0 flex-1 outline-none">
          <Graphics />
        </Tabs.Content>
        <Tabs.Content value="controls" className="min-w-0 flex-1 outline-none">
          <Controls />
        </Tabs.Content>
      </Tabs.Root>
    </Screen>
  );
}

function Setting({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
      <p aria-hidden className="w-32 shrink-0 text-sm text-moon-white short:w-24">{name}</p>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Stored as they are picked; the match reads them when it starts. */
function Graphics() {
  const isTouch = useIsTouch();
  const [level, setLevel] = useState(DEFAULT_GRAPHICS_LEVEL);
  const [resolution, setResolution] = useState(DEFAULT_RESOLUTION);
  const [antialias, setAntialiasOn] = useState(false);

  // Read after mount: localStorage doesn't exist during SSR.
  useEffect(() => {
    setLevel(getGraphicsLevel());
    setResolution(getRenderResolution());
    setAntialiasOn(getAntialias());
  }, []);

  const distance = `${Math.round(getDistanceScale(level) * 100)}%`;

  return (
    <div className="mt-4 flex flex-col gap-3 short:mt-0 short:gap-1.5">
      <Setting name="Quality">
        <SegmentedControl
          hideLabel
          label="Graphics quality"
          value={level}
          options={isTouch ? TOUCH_QUALITY : QUALITY}
          onChange={(v) => { setLevel(v); setGraphicsLevel(v); }}
          className="[&_label]:px-1"
        />
      </Setting>
      {/* Follows from the quality: nothing to pick. */}
      <div className="flex items-center gap-4">
        <p className="w-32 shrink-0 text-sm text-moon-mute short:w-24">Draw distance</p>
        <div
          role="meter"
          aria-label="Draw distance"
          aria-valuemin={Math.round(getDistanceScale(MIN_GRAPHICS_LEVEL) * 100)}
          aria-valuemax={Math.round(getDistanceScale(MAX_GRAPHICS_LEVEL) * 100)}
          aria-valuenow={Math.round(getDistanceScale(level) * 100)}
          aria-valuetext={distance}
          className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-moon-slate/40"
        >
          <div
            className="h-full rounded-full bg-moon-mute transition-[width]"
            style={{ width: `${(getDistanceScale(level) / getDistanceScale(MAX_GRAPHICS_LEVEL)) * 100}%` }}
          />
        </div>
        <p className="w-11 shrink-0 text-right text-xs tabular-nums text-moon-mute">{distance}</p>
      </div>
      <Setting name="Resolution">
        <SegmentedControl
          hideLabel
          label="Render resolution"
          value={resolution}
          options={RESOLUTIONS}
          onChange={(v) => { setResolution(v); setRenderResolution(v); }}
          className="[&_label]:px-1"
        />
      </Setting>
      <Setting name="Anti-aliasing">
        <SegmentedControl
          hideLabel
          label="Anti-aliasing"
          value={antialias ? 1 : 0}
          options={ON_OFF}
          onChange={(v) => { setAntialiasOn(v === 1); setAntialias(v === 1); }}
        />
      </Setting>
      <p className="text-xs text-moon-mute">Lower is faster. Changes apply next match.</p>
    </div>
  );
}

/** Applies at once. */
function Controls() {
  const isTouch = useIsTouch();
  const touch = <SensitivitySlider kind="touch" label="Touch look sensitivity" />;
  const mouse = <SensitivitySlider kind="mouse" label="Mouse look sensitivity" />;
  return (
    <div className="mt-2 short:mt-0 short:grid short:grid-cols-2 short:gap-4">
      {/* This device's own first. */}
      {isTouch ? <>{touch}{mouse}</> : <>{mouse}{touch}</>}
    </div>
  );
}
