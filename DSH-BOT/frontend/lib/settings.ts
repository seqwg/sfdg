import { useEffect, useState } from "react";
import type { ActionType } from "./types";

// Настройки прогрева: для каждого действия — интенсивность 0–100%
export type WarmSettings = Record<ActionType, number>;

export type PresetName = "careful" | "medium" | "active";

// Описание действий для интерфейса
export const ACTION_INFO: {
  key: ActionType;
  icon: string;
  title: string;
  hint: string;
  soon?: boolean;
}[] = [
  { key: "scroll", icon: "📜", title: "Скролл ленты", hint: "Как активно листать ленту" },
  {
    key: "story_like",
    icon: "⭐",
    title: "Лайки историй",
    hint: "Требует обновления библиотеки",
    soon: true,
  },
  { key: "post_like", icon: "❤️", title: "Лайки постов", hint: "Шанс лайкнуть пост в канале" },
  { key: "online", icon: "🟢", title: "Статус «в сети»", hint: "Как часто быть онлайн" },
  { key: "chat", icon: "💬", title: "Общение между аккаунтами", hint: "Частота переписок" },
];

// Готовые режимы
export const PRESETS: Record<PresetName, { label: string; values: WarmSettings }> = {
  careful: {
    label: "Осторожно",
    values: { scroll: 30, story_like: 10, post_like: 8, online: 40, chat: 5 },
  },
  medium: {
    label: "Средне",
    values: { scroll: 60, story_like: 30, post_like: 25, online: 70, chat: 20 },
  },
  active: {
    label: "Активно",
    values: { scroll: 90, story_like: 60, post_like: 55, online: 95, chat: 45 },
  },
};

export const DEFAULT_SETTINGS: WarmSettings = PRESETS.medium.values;

const STORAGE_KEY = "warm_settings_v1";

// Хук настроек с сохранением в браузере (localStorage)
export function useWarmSettings() {
  const [settings, setSettings] = useState<WarmSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  // Загружаем сохранённое при первом рендере
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
    } catch {
      // игнорируем повреждённые данные
    }
    setLoaded(true);
  }, []);

  // Сохраняем при изменениях
  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  }, [settings, loaded]);

  function setOne(key: ActionType, value: number) {
    setSettings((prev) => ({ ...prev, [key]: value }));
  }

  function applyPreset(name: PresetName) {
    setSettings({ ...PRESETS[name].values });
  }

  // Определяем, совпадают ли текущие настройки с каким-то пресетом
  const activePreset = (Object.keys(PRESETS) as PresetName[]).find((name) =>
    (Object.keys(PRESETS[name].values) as ActionType[]).every(
      (k) => PRESETS[name].values[k] === settings[k]
    )
  );

  return { settings, setOne, applyPreset, activePreset, loaded };
}
