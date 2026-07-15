import type { Account } from "./api";

// Краткая инфо профиля (имя/юзернейм) — приходит с бэкенда
export type Summary = {
  first_name: string;
  last_name: string;
  username: string;
  id: number | null;
  is_premium: boolean;
  photo_b64: string | null;
};

// Статус аккаунта в системе прогрева
export type WarmStatus =
  | "warming" // прогрев активен
  | "online" // в сети (имитация), прогрев не запущен
  | "idle" // авторизован, готов, но простаивает
  | "needs_login" // не авторизован — нужен вход
  | "banned"; // заблокирован / спам-блок

// Типы действий прогрева
export type ActionType = "scroll" | "story_like" | "post_like" | "online" | "chat";

// Аккаунт в интерфейсе прогрева (расширяет реальный Account с бэкенда)
export type WarmAccount = Account & {
  status: WarmStatus;
  lastAction: { type: ActionType; at: number } | null;
  stats: {
    storyLikes: number;
    postLikes: number;
    messages: number;
    scrolls: number;
  };
};

// Метаданные статусов: подпись + неоновый цвет
export const STATUS_META: Record<
  WarmStatus,
  { label: string; dot: string; glow: string; text: string }
> = {
  warming: {
    label: "Прогрев",
    dot: "bg-violet-400",
    glow: "shadow-[0_0_8px_2px_rgba(167,139,250,0.7)]",
    text: "text-violet-300",
  },
  online: {
    label: "В сети",
    dot: "bg-emerald-400",
    glow: "shadow-[0_0_8px_2px_rgba(52,211,153,0.7)]",
    text: "text-emerald-300",
  },
  idle: {
    label: "Готов",
    dot: "bg-sky-400/80",
    glow: "shadow-[0_0_6px_1px_rgba(56,189,248,0.5)]",
    text: "text-sky-300/80",
  },
  needs_login: {
    label: "Нужен вход",
    dot: "bg-amber-400",
    glow: "shadow-[0_0_8px_2px_rgba(251,191,36,0.6)]",
    text: "text-amber-300",
  },
  banned: {
    label: "Блок",
    dot: "bg-red-500",
    glow: "shadow-[0_0_8px_2px_rgba(239,68,68,0.7)]",
    text: "text-red-300",
  },
};

// Человекочитаемые подписи действий
export const ACTION_LABELS: Record<ActionType, string> = {
  scroll: "пролистал ленту",
  story_like: "лайкнул историю",
  post_like: "лайкнул пост",
  online: "был в сети",
  chat: "написал сообщение",
};

// Превращает реальный аккаунт с бэкенда в аккаунт прогрева.
// Пока бэкенд не отдаёт данные прогрева — статус выводим из авторизации.
export function toWarmAccount(acc: Account): WarmAccount {
  return {
    ...acc,
    status: acc.authorized ? "idle" : "needs_login",
    lastAction: null,
    stats: { storyLikes: 0, postLikes: 0, messages: 0, scrolls: 0 },
  };
}
