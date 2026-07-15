"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { api, type WarmStatusItem, type ActivityEvent } from "@/lib/api";
import {
  type WarmAccount,
  type Summary,
  type ActionType,
  STATUS_META,
  ACTION_LABELS,
  toWarmAccount,
} from "@/lib/types";
import { useWarmSettings } from "@/lib/settings";
import WarmSettingsPanel from "@/components/WarmSettings";

// Относительное время: "только что", "5 сек назад", "2 мин назад"...
function timeAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const s = Math.floor(diff / 1000);
  if (s < 5) return "только что";
  if (s < 60) return `${s} сек назад`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} мин назад`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ч назад`;
  return `${Math.floor(h / 24)} дн назад`;
}

// Цвет точки события по типу действия
const ACTION_DOT: Record<string, string> = {
  online: "bg-emerald-400",
  story_like: "bg-yellow-400",
  post_like: "bg-rose-400",
  scroll: "bg-sky-400",
  chat: "bg-violet-400",
};

// Иконки счётчиков действий на карточке (порядок = порядок вывода)
const STAT_ICONS: [string, string][] = [
  ["online", "🟢"],
  ["scroll", "📜"],
  ["post_like", "❤️"],
  ["chat", "💬"],
  ["story_like", "⭐"],
];

export default function WarmupPage() {
  const router = useRouter();
  const [baseAccounts, setBaseAccounts] = useState<WarmAccount[]>([]);
  const [warmMap, setWarmMap] = useState<Record<string, WarmStatusItem>>({});
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [summaries, setSummaries] = useState<Record<string, Summary>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const { settings, setOne, applyPreset, activePreset } = useWarmSettings();

  function showNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(""), 3500);
  }

  const refresh = useCallback(async () => {
    const data = await api.getAccounts();
    setBaseAccounts(data.map(toWarmAccount));
  }, []);

  const refreshWarm = useCallback(async () => {
    try {
      const [list, events] = await Promise.all([
        api.warmupStatus(),
        api.warmupActivity(60),
      ]);
      setWarmMap(Object.fromEntries(list.map((x) => [x.account_id, x])));
      setActivity(events);
    } catch {
      // мотор недоступен — оставляем как есть
    }
  }, []);

  useEffect(() => {
    Promise.all([refresh(), refreshWarm()])
      .catch(() => setBaseAccounts([]))
      .finally(() => setLoading(false));
  }, [refresh, refreshWarm]);

  // Живой опрос статусов прогрева каждые 3 секунды
  useEffect(() => {
    const id = setInterval(refreshWarm, 3000);
    return () => clearInterval(id);
  }, [refreshWarm]);

  // Список аккаунтов обновляем реже (новые/вошедшие появятся сами)
  useEffect(() => {
    const id = setInterval(() => {
      refresh().catch(() => {});
    }, 15000);
    return () => clearInterval(id);
  }, [refresh]);

  // Накладываем живой статус прогрева поверх базовых аккаунтов
  const accounts = useMemo<WarmAccount[]>(
    () =>
      baseAccounts.map((a) => {
        const w = warmMap[a.id];
        if (w && w.status === "warming") {
          return {
            ...a,
            status: "warming",
            lastAction: w.last_action
              ? { type: w.last_action.type as ActionType, at: w.last_action.at }
              : null,
          };
        }
        return a;
      }),
    [baseAccounts, warmMap]
  );

  async function handleStart() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await api.startWarmup(ids, settings);
      await refreshWarm();
      if (res.skipped.length > 0) {
        showNotice(
          `Запущено: ${res.started.length}. Пропущено (не авторизованы): ${res.skipped.length}.`
        );
      } else {
        showNotice(`Прогрев запущен для ${res.started.length} акк.`);
      }
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка запуска");
    } finally {
      setBusy(false);
    }
  }

  async function handleStop() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await api.stopWarmup(ids);
      await refreshWarm();
      showNotice(`Прогрев остановлен для ${ids.length} акк.`);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка остановки");
    } finally {
      setBusy(false);
    }
  }

  async function handleStopAll() {
    const ids = accounts.filter((a) => a.status === "warming").map((a) => a.id);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await api.stopWarmup(ids);
      await refreshWarm();
      showNotice(`Прогрев остановлен у всех (${ids.length}).`);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка остановки");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSessions() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!confirm(`Сбросить ЧУЖИЕ сессии у ${ids.length} акк.? Останется только вход из этой системы.`))
      return;
    setBusy(true);
    try {
      const res = await api.resetSessions(ids);
      if (res.failed.length > 0) {
        showNotice(`Сброшено: ${res.ok.length}. Не удалось: ${res.failed.length}.`);
      } else {
        showNotice(`Чужие сессии сброшены у ${res.ok.length} акк.`);
      }
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка сброса");
    } finally {
      setBusy(false);
    }
  }

  async function handlePrivacy() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (
      !confirm(
        `Применить безопасные настройки приватности к ${ids.length} акк.?\n\n` +
          "Телефон, заходы, пересылки, P2P → Никто.\n" +
          "Звонки, приглашения, поиск по номеру → Только контакты.\n" +
          "Фото профиля → Все."
      )
    )
      return;
    setBusy(true);
    try {
      const res = await api.applyPrivacy(ids);
      if (res.failed.length > 0) {
        showNotice(`Готово: ${res.ok.length}. С проблемами: ${res.failed.length}.`);
      } else {
        showNotice(`Приватность настроена у ${res.ok.length} акк.`);
      }
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка приватности");
    } finally {
      setBusy(false);
    }
  }

  async function handleUsernames() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (
      !confirm(
        `Выдать @username аккаунтам без него (выбрано ${ids.length})?\n\n` +
          "У кого username уже есть — не трогаем. Нужно для переписки между аккаунтами."
      )
    )
      return;
    setBusy(true);
    try {
      const res = await api.autoUsernames(ids);
      const assigned = res.results.filter((r) => r.status === "ok").length;
      const existed = res.results.filter((r) => r.status === "exists").length;
      const errs = res.results.filter((r) => r.status === "error").length;
      showNotice(
        `Выдано: ${assigned}, уже было: ${existed}${errs ? `, ошибок: ${errs}` : ""}.`
      );
      setSummaries({}); // сбрасываем кеш, чтобы подтянулись новые @username
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка выдачи username");
    } finally {
      setBusy(false);
    }
  }

  async function handleChannels() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const input = prompt(
      "Каналы для подписки (через запятую, можно с @).\n" +
        "Аккаунты будут их листать и лайкать:",
      "durov, telegram"
    );
    if (input === null) return;
    const channels = input
      .split(/[\s,]+/)
      .map((s) => s.trim().replace(/^@/, ""))
      .filter(Boolean);
    if (channels.length === 0) {
      showNotice("Каналы не указаны");
      return;
    }
    setBusy(true);
    try {
      const res = await api.joinChannels(ids, channels);
      const total = res.results.reduce((a, r) => a + r.joined, 0);
      showNotice(`Подписок добавлено: ${total} (на ${ids.length} акк.)`);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Ошибка подписки");
    } finally {
      setBusy(false);
    }
  }

  // Подтягиваем имена/юзернеймы авторизованных аккаунтов
  useEffect(() => {
    accounts
      .filter((a) => a.authorized && !summaries[a.id])
      .forEach((a) => {
        api
          .getSummary(a.id)
          .then((s) => setSummaries((prev) => ({ ...prev, [a.id]: s })))
          .catch(() => {});
      });
  }, [accounts, summaries]);

  const toggleOne = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const allSelected = accounts.length > 0 && selected.size === accounts.length;
  const toggleAll = useCallback(() => {
    setSelected(allSelected ? new Set() : new Set(accounts.map((a) => a.id)));
  }, [allSelected, accounts]);

  const counts = useMemo(() => {
    const c = { warming: 0, online: 0, idle: 0, needs_login: 0, banned: 0 };
    accounts.forEach((a) => (c[a.status] += 1));
    return c;
  }, [accounts]);

  function nameOf(id: string) {
    return summaries[id]?.first_name || baseAccounts.find((a) => a.id === id)?.label || id;
  }

  if (loading)
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="w-5 h-5 border-2 border-white/10 border-t-violet-500 rounded-full animate-spin" />
      </div>
    );

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 pb-28 space-y-6">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-lg">
            🔥
          </div>
          <div>
            <h1 className="font-semibold text-base leading-tight">Прогрев</h1>
            <p className="text-[11px] text-white/35 leading-tight">
              Пульт управления парком аккаунтов
            </p>
          </div>
        </div>
        <button
          onClick={() => router.push("/setup?from=warmup")}
          className="flex items-center gap-1.5 text-xs text-white/50 hover:text-white transition-colors border border-white/10 hover:border-white/20 rounded-lg px-3 py-1.5"
        >
          <span className="text-base leading-none">+</span> Аккаунт
        </button>
      </header>

      {/* Stat chips */}
      {accounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <StatChip label="Всего" value={accounts.length} tone="text-white/70" />
          <StatChip label="Прогрев" value={counts.warming} tone="text-violet-300" />
          <StatChip label="Готовы" value={counts.idle} tone="text-sky-300/80" />
          {counts.needs_login > 0 && (
            <StatChip label="Нужен вход" value={counts.needs_login} tone="text-amber-300" />
          )}
          {counts.banned > 0 && (
            <StatChip label="Блок" value={counts.banned} tone="text-red-300" />
          )}
        </div>
      )}

      {/* Empty state */}
      {accounts.length === 0 ? (
        <div className="card flex flex-col items-center text-center gap-3 px-6 py-12">
          <div className="w-12 h-12 rounded-2xl bg-violet-600/15 border border-violet-500/25 flex items-center justify-center text-2xl">
            🔥
          </div>
          <div className="space-y-1">
            <p className="font-medium">Пока нет аккаунтов</p>
            <p className="text-sm text-white/40 max-w-xs">
              Добавь первый аккаунт, чтобы начать настраивать прогрев.
            </p>
          </div>
          <button onClick={() => router.push("/setup?from=warmup")} className="btn-primary max-w-[200px]">
            Добавить аккаунт
          </button>
        </div>
      ) : (
        <>
          {/* Warming settings */}
          <WarmSettingsPanel
            settings={settings}
            activePreset={activePreset}
            onChange={setOne}
            onPreset={applyPreset}
          />

          {/* Select-all row */}
          <div className="flex items-center justify-between px-1">
            <button
              onClick={toggleAll}
              className="flex items-center gap-2 text-xs text-white/40 hover:text-white/70 transition-colors"
            >
              <Checkbox checked={allSelected} indeterminate={selected.size > 0 && !allSelected} />
              {allSelected ? "Снять выделение" : "Выбрать все"}
            </button>
            {counts.warming > 0 ? (
              <button
                onClick={handleStopAll}
                disabled={busy}
                className="text-xs font-medium text-white/45 hover:text-red-300 transition-colors disabled:opacity-40"
                title="Остановить прогрев у всех аккаунтов"
              >
                ⏹ Стоп всем ({counts.warming})
              </button>
            ) : (
              <span className="label">Аккаунты</span>
            )}
          </div>

          {/* Accounts list */}
          <section className="space-y-2">
            {accounts.map((acc) => (
              <AccountRow
                key={acc.id}
                account={acc}
                summary={summaries[acc.id]}
                error={acc.status === "warming" ? warmMap[acc.id]?.error ?? null : null}
                stats={acc.status === "warming" ? warmMap[acc.id]?.stats : undefined}
                selected={selected.has(acc.id)}
                onToggle={() => toggleOne(acc.id)}
                onLogin={() => router.push(`/login?accountId=${acc.id}`)}
                onProfile={() => router.push(`/profile/${acc.id}?from=warmup`)}
              />
            ))}
          </section>

          {/* Live activity feed */}
          <ActivityFeed activity={activity} nameOf={nameOf} />
        </>
      )}

      {/* Notice */}
      {notice && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 bg-white/8 backdrop-blur-md border border-white/15 text-white/80 text-xs rounded-xl px-4 py-2.5 shadow-lg">
          {notice}
        </div>
      )}

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-6 z-40 w-[min(92vw,560px)]">
          <div className="card !bg-[#12121c]/90 backdrop-blur-xl !border-white/12 shadow-2xl flex items-center gap-3 px-4 py-3">
            <span className="text-sm">
              Выбрано{" "}
              <span className="text-violet-300 font-semibold">{selected.size}</span>
            </span>
            <div className="h-5 w-px bg-white/10" />
            <div className="flex items-center gap-2 flex-1 flex-wrap">
              <button
                onClick={handleStart}
                disabled={busy}
                className="flex items-center gap-1.5 text-xs font-medium bg-violet-600 hover:bg-violet-500 text-white rounded-lg px-3 py-1.5 transition-colors active:scale-[0.98] disabled:opacity-50"
              >
                ▶ Прогрев
              </button>
              <button
                onClick={handleStop}
                disabled={busy}
                className="text-xs font-medium border border-white/10 hover:border-white/25 text-white/70 hover:text-white rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
              >
                ■ Стоп
              </button>
              <button
                onClick={handlePrivacy}
                disabled={busy}
                className="text-xs font-medium border border-emerald-500/20 text-emerald-300/90 hover:border-emerald-500/40 hover:text-emerald-200 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                title="Применить безопасные настройки приватности"
              >
                🛡 Приватность
              </button>
              <button
                onClick={handleUsernames}
                disabled={busy}
                className="text-xs font-medium border border-sky-500/20 text-sky-300/90 hover:border-sky-500/40 hover:text-sky-200 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                title="Выдать @username аккаунтам без него (для переписки)"
              >
                @ Юзернеймы
              </button>
              <button
                onClick={handleChannels}
                disabled={busy}
                className="text-xs font-medium border border-indigo-500/20 text-indigo-300/90 hover:border-indigo-500/40 hover:text-indigo-200 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                title="Подписать аккаунты на каналы (для скролла и лайков)"
              >
                📡 Каналы
              </button>
              <button
                onClick={handleResetSessions}
                disabled={busy}
                className="text-xs font-medium border border-amber-500/20 text-amber-300/90 hover:border-amber-500/40 hover:text-amber-200 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                title="Сбросить чужие сессии (другие устройства)"
              >
                🔒 Сессии
              </button>
            </div>
            <button
              onClick={() => setSelected(new Set())}
              className="text-xs text-white/35 hover:text-white/70 transition-colors"
            >
              Снять
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Stat chip ───────────────────────────────────────────────────────

function StatChip({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center gap-1.5 bg-white/4 border border-white/8 rounded-xl px-3 py-1.5">
      <span className={`text-sm font-semibold ${tone}`}>{value}</span>
      <span className="text-[11px] text-white/35">{label}</span>
    </div>
  );
}

// ─── Activity feed ────────────────────────────────────────────────────

function ActivityFeed({
  activity,
  nameOf,
}: {
  activity: ActivityEvent[];
  nameOf: (id: string) => string;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <span className="label">Лента активности</span>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[10px] text-white/30">в реальном времени</span>
        </div>
      </div>
      <div className="card !bg-[#0a0a12] font-mono text-xs p-3 max-h-72 overflow-y-auto">
        {activity.length === 0 ? (
          <p className="text-white/25 py-6 text-center">
            Пока тихо. Запусти прогрев — события появятся здесь.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {activity.map((e, i) => (
              <li key={`${e.account_id}-${e.at}-${i}`} className="flex items-center gap-2">
                <span className="text-white/25 tabular-nums shrink-0">
                  {new Date(e.at).toLocaleTimeString("ru-RU", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${ACTION_DOT[e.type] ?? "bg-white/40"}`}
                />
                <span className="text-white/75 truncate max-w-[120px]">{nameOf(e.account_id)}</span>
                <span className="text-white/40 shrink-0">
                  {ACTION_LABELS[e.type as ActionType] ?? e.type}
                </span>
                <span className="text-white/20 ml-auto shrink-0">{timeAgo(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ─── Account row ──────────────────────────────────────────────────────

function AccountRow({
  account,
  summary,
  error,
  stats,
  selected,
  onToggle,
  onLogin,
  onProfile,
}: {
  account: WarmAccount;
  summary?: Summary;
  error?: string | null;
  stats?: Record<string, number>;
  selected: boolean;
  onToggle: () => void;
  onLogin: () => void;
  onProfile: () => void;
}) {
  const meta = STATUS_META[account.status];
  const displayName = summary?.first_name || account.label;
  // Берём первый ПОЛНЫЙ символ (Array.from корректно работает с эмодзи)
  const firstChar = (s: string) => Array.from(s.trim())[0] ?? "";
  const initial = (firstChar(summary?.first_name || "") || firstChar(account.label) || "?").toUpperCase();

  return (
    <div
      className={`card flex items-center gap-3 px-4 py-3.5 transition-colors ${
        selected ? "!border-violet-500/40 !bg-violet-500/5" : ""
      }`}
    >
      {/* Checkbox */}
      <button onClick={onToggle} className="shrink-0">
        <Checkbox checked={selected} />
      </button>

      {/* Avatar with status dot */}
      <div className="relative shrink-0">
        {summary?.photo_b64 ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`data:image/jpeg;base64,${summary.photo_b64}`}
            alt={displayName}
            className="w-9 h-9 rounded-xl object-cover border border-violet-500/30"
          />
        ) : (
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-semibold border ${
              account.authorized
                ? "bg-violet-600/20 border-violet-500/30 text-violet-200"
                : "bg-white/5 border-white/10 text-white/30"
            }`}
          >
            {initial}
          </div>
        )}
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#080810] ${meta.dot} ${meta.glow}`}
        />
      </div>

      {/* Name + telegram info */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="text-sm font-medium truncate">{displayName}</span>
          {summary?.is_premium && (
            <span className="text-[9px] bg-yellow-500/15 text-yellow-400 border border-yellow-500/20 px-1 py-0.5 rounded-full leading-none">
              ✦
            </span>
          )}
        </div>
        <p className="text-[11px] text-white/30 leading-tight truncate">
          {summary?.username ? (
            <span>@{summary.username}</span>
          ) : (
            <span className="text-white/20">{account.label}</span>
          )}
          {account.lastAction ? (
            <span> · {ACTION_LABELS[account.lastAction.type]}</span>
          ) : (
            <span className="text-white/20"> · нет активности</span>
          )}
        </p>
        {error && (
          <p className="text-[10px] text-amber-400/80 leading-tight truncate" title={error}>
            ⚠ {error}
          </p>
        )}
        {stats && STAT_ICONS.some(([k]) => stats[k]) && (
          <div className="flex items-center gap-2.5 text-[10px] text-white/40 leading-tight mt-0.5">
            {STAT_ICONS.map(([key, icon]) =>
              stats[key] ? (
                <span key={key} className="tabular-nums">
                  {icon} {stats[key]}
                </span>
              ) : null
            )}
          </div>
        )}
      </div>

      {/* Status label */}
      <span className={`text-[11px] font-medium shrink-0 ${meta.text}`}>{meta.label}</span>

      {/* Actions */}
      <div className="flex items-center gap-3 shrink-0">
        {!account.authorized ? (
          <button
            onClick={onLogin}
            className="text-xs text-amber-400 hover:text-amber-300 transition-colors"
          >
            Войти
          </button>
        ) : (
          <button
            onClick={onProfile}
            className="text-xs text-white/30 hover:text-violet-400 transition-colors"
          >
            Профиль
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Checkbox ─────────────────────────────────────────────────────────

function Checkbox({
  checked,
  indeterminate = false,
}: {
  checked: boolean;
  indeterminate?: boolean;
}) {
  return (
    <span
      className={`flex items-center justify-center w-4 h-4 rounded-[5px] border transition-colors ${
        checked || indeterminate
          ? "bg-violet-600 border-violet-500"
          : "border-white/20 hover:border-white/40"
      }`}
    >
      {checked && (
        <svg className="w-3 h-3 text-white" viewBox="0 0 20 20" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.1 3.1 6.8-6.8a1 1 0 0 1 1.4 0Z"
            clipRule="evenodd"
          />
        </svg>
      )}
      {indeterminate && !checked && <span className="w-2 h-0.5 bg-white rounded-full" />}
    </span>
  );
}
