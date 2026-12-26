"use client";

import { useEffect, useState, type ReactNode } from "react";
import * as Tabs from "@radix-ui/react-tabs";

import { Screen } from "@/components/menu/Frame";
import { Button, SegmentedControl } from "@/components/ui";
import { useIsTouch } from "@/hooks/useIsTouch";
import {
  getTextures,
  setTextures,
  RESOLUTION_STEPS,
  DEFAULT_RESOLUTION,
  getRenderResolution,
  setRenderResolution,
  getAntialias,
  setAntialias,
} from "@/lib/graphicsSettings";
import { SensitivitySlider } from "./SensitivitySlider";

const RESOLUTIONS = RESOLUTION_STEPS.map((r) => ({ value: r, label: `${Math.round(r * 100)}%` }));
const ON_OFF = [
  { value: 0, label: "Off" },
  { value: 1, label: "On" },
] as const;

const TAB = "min-h-11 flex-1 cursor-pointer rounded-[4px] font-game text-base text-moon-mute moon-focus hover:text-moon-white data-[state=active]:moon-ember-tint data-[state=active]:text-moon-ember";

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
      <Tabs.Root defaultValue="graphics" orientation={sideways ? "vertical" : "horizontal"} className="w-full max-w-xl rounded-moon bg-moon-raised/95 p-5 short:flex short:max-w-3xl short:gap-3 short:p-2">
        <h2 className="mb-3 font-game text-lg leading-tight short:hidden">Settings</h2>
        <Tabs.List aria-label="Settings" className="flex gap-0.5 rounded-moon bg-moon-well/85 p-1 short:w-24 short:shrink-0 short:flex-col short:self-start">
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
  const [textures, setTexturesOn] = useState(false);
  const [resolution, setResolution] = useState(DEFAULT_RESOLUTION);
  const [antialias, setAntialiasOn] = useState(false);

  // Read after mount: localStorage doesn't exist during SSR.
  useEffect(() => {
    setTexturesOn(getTextures());
    setResolution(getRenderResolution());
    setAntialiasOn(getAntialias());
  }, []);

  return (
    <div className="mt-4 flex flex-col gap-3 short:mt-0 short:gap-1.5">
      {/* Phones and tablets never load them. */}
      {!isTouch && (
        <Setting name="Textures">
          <SegmentedControl
            hideLabel
            label="Textures"
            value={textures ? 1 : 0}
            options={ON_OFF}
            onChange={(v) => { setTexturesOn(v === 1); setTextures(v === 1); }}
          />
        </Setting>
      )}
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
