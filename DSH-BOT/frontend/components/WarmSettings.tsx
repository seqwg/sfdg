"use client";

import { useState } from "react";
import type { ActionType } from "@/lib/types";
import {
  ACTION_INFO,
  PRESETS,
  type PresetName,
  type WarmSettings,
} from "@/lib/settings";

export default function WarmSettingsPanel({
  settings,
  activePreset,
  onChange,
  onPreset,
}: {
  settings: WarmSettings;
  activePreset?: PresetName;
  onChange: (key: ActionType, value: number) => void;
  onPreset: (name: PresetName) => void;
}) {
  const [open, setOpen] = useState(true);

  return (
    <div className="card overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3.5"
      >
        <div className="flex items-center gap-2.5">
          <span className="text-base">⚙️</span>
          <div className="text-left">
            <p className="text-sm font-medium leading-tight">Настройки прогрева</p>
            <p className="text-[11px] text-white/35 leading-tight">
              Интенсивность каждого действия
            </p>
          </div>
        </div>
        <span className={`text-white/30 text-xs transition-transform ${open ? "rotate-180" : ""}`}>
          ▼
        </span>
      </button>

      {open && (
        <div className="border-t border-white/5 px-4 py-4 space-y-5">
          {/* Presets */}
          <div className="space-y-1.5">
            <span className="label">Быстрый режим</span>
            <div className="flex gap-2">
              {(Object.keys(PRESETS) as PresetName[]).map((name) => {
                const active = activePreset === name;
                return (
                  <button
                    key={name}
                    onClick={() => onPreset(name)}
                    className={`flex-1 text-xs font-medium rounded-lg px-3 py-2 border transition-colors ${
                      active
                        ? "bg-violet-600/25 text-violet-200 border-violet-500/40"
                        : "bg-white/4 text-white/50 border-white/8 hover:border-white/20 hover:text-white/80"
                    }`}
                  >
                    {PRESETS[name].label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sliders */}
          <div className="space-y-4">
            {ACTION_INFO.map((a) => (
              <SliderRow
                key={a.key}
                icon={a.icon}
                title={a.title}
                hint={a.hint}
                soon={a.soon}
                value={settings[a.key]}
                onChange={(v) => onChange(a.key, v)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SliderRow({
  icon,
  title,
  hint,
  value,
  soon,
  onChange,
}: {
  icon: string;
  title: string;
  hint: string;
  value: number;
  soon?: boolean;
  onChange: (v: number) => void;
}) {
  const off = value === 0;
  return (
    <div className={`space-y-1.5 ${soon ? "opacity-50" : ""}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm shrink-0">{icon}</span>
          <div className="min-w-0">
            <p className="text-sm leading-tight truncate flex items-center gap-1.5">
              {title}
              {soon && (
                <span className="text-[9px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded bg-white/8 text-white/40 border border-white/10">
                  скоро
                </span>
              )}
            </p>
            <p className="text-[10px] text-white/30 leading-tight truncate">{hint}</p>
          </div>
        </div>
        <span
          className={`text-xs font-semibold tabular-nums shrink-0 w-12 text-right ${
            off ? "text-white/25" : "text-violet-300"
          }`}
        >
          {soon ? "—" : off ? "выкл" : `${value}%`}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={value}
        disabled={soon}
        onChange={(e) => onChange(Number(e.target.value))}
        className="slider disabled:cursor-not-allowed"
        style={{
          background: `linear-gradient(to right, #a78bfa ${value}%, rgba(255,255,255,0.1) ${value}%)`,
        }}
      />
    </div>
  );
}
