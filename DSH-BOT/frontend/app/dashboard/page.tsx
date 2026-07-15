"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { api, type Account, type Task } from "@/lib/api";

export default function DashboardPage() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshAccounts = useCallback(async () => {
    const data = await api.getAccounts();
    if (data.length === 0) { router.replace("/setup"); return; }
    setAccounts(data);
  }, [router]);

  const refreshTasks = useCallback(async () => {
    setTasks(await api.getTasks());
  }, []);

  useEffect(() => {
    Promise.all([refreshAccounts(), refreshTasks()])
      .catch(() => router.replace("/"))
      .finally(() => setLoading(false));
  }, [refreshAccounts, refreshTasks, router]);

  useEffect(() => {
    const hasActive = tasks.some((t) => t.status === "running" || t.status === "waiting");
    if (!hasActive) return;
    const id = setInterval(refreshTasks, 2000);
    return () => clearInterval(id);
  }, [tasks, refreshTasks]);

  const runningTasks = tasks.filter((t) => t.status === "running" || t.status === "waiting");
  const doneTasks = tasks.filter((t) => t.status !== "running" && t.status !== "waiting");

  if (loading) return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-5 h-5 border-2 border-white/10 border-t-violet-500 rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-8">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
            <svg className="w-4 h-4 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5" />
            </svg>
          </div>
          <span className="font-semibold text-base">DSH Userbot</span>
        </div>
        <button onClick={() => router.push("/setup")}
          className="flex items-center gap-1.5 text-xs text-white/50 hover:text-white transition-colors border border-white/10 hover:border-white/20 rounded-lg px-3 py-1.5">
          <span className="text-base leading-none">+</span> Аккаунт
        </button>
      </header>

      {/* Active tasks banner */}
      {runningTasks.length > 0 && (
        <div className="flex items-center gap-3 bg-violet-500/10 border border-violet-500/20 rounded-2xl px-4 py-3">
          <div className="w-2 h-2 rounded-full bg-violet-400 animate-pulse" />
          <span className="text-sm text-violet-300">
            {runningTasks.length === 1 ? "1 рассылка" : `${runningTasks.length} рассылки`} в процессе
          </span>
        </div>
      )}

      {/* Accounts */}
      <section className="space-y-2">
        <p className="label px-1">Аккаунты</p>
        {accounts.map((acc) => (
          <AccountCard key={acc.id} account={acc} onDeleted={refreshAccounts} onBroadcast={refreshTasks} />
        ))}
      </section>

      {/* Campaign */}
      <CampaignPanel accounts={accounts} onStarted={refreshTasks} />

      {/* Running tasks */}
      {runningTasks.length > 0 && (
        <section className="space-y-2">
          <p className="label px-1">Активные задачи</p>
          {runningTasks.map((t) => (
            <TaskCard key={t.id} task={t} accounts={accounts} onUpdate={refreshTasks} />
          ))}
        </section>
      )}

      {/* Completed tasks */}
      {doneTasks.length > 0 && (
        <section className="space-y-2">
          <p className="label px-1">Завершённые</p>
          {[...doneTasks].reverse().slice(0, 5).map((t) => (
            <TaskCard key={t.id} task={t} accounts={accounts} onUpdate={refreshTasks} />
          ))}
        </section>
      )}
    </div>
  );
}

// ─── Account Card ───────────────────────────────────────────────────

type Summary = { first_name: string; last_name: string; username: string; id: number | null; is_premium: boolean };

function AccountCard({ account, onDeleted, onBroadcast }: {
  account: Account;
  onDeleted: () => void;
  onBroadcast: () => void;
}) {
  const router = useRouter();
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelValue, setLabelValue] = useState(account.label);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    if (!account.authorized) return;
    api.getSummary(account.id).then(setSummary).catch(() => {});
  }, [account.id, account.authorized]);

  async function saveLabel() {
    const trimmed = labelValue.trim();
    if (trimmed && trimmed !== account.label) {
      try { await api.renameAccount(account.id, trimmed); }
      catch { setLabelValue(account.label); }
    } else {
      setLabelValue(account.label);
    }
    setEditingLabel(false);
  }
  const [open, setOpen] = useState(false);
  const [folders, setFolders] = useState<{ id: number; title: string }[]>([]);
  const [channels, setChannels] = useState<{ id: number; title: string; username: string }[]>([]);
  const [folderId, setFolderId] = useState<number | "">("");
  const [channelId, setChannelId] = useState<number | "">("");
  const [loop, setLoop] = useState(false);
  const [cycleDelay, setCycleDelay] = useState(0);
  const [delayMin, setDelayMin] = useState(3);
  const [delayMax, setDelayMax] = useState(10);
  const [preview, setPreview] = useState<{ text: string; type: string } | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [error, setError] = useState("");
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function loadData() {
    setLoadingData(true);
    try {
      const [f, c] = await Promise.all([api.getFolders(account.id), api.getChannels(account.id)]);
      setFolders(f);
      setChannels(c);
    } catch { setError("Не удалось загрузить данные"); }
    finally { setLoadingData(false); }
  }

  function toggleOpen() {
    if (!open && folders.length === 0) loadData();
    setOpen((v) => !v);
  }

  // Загружаем предпросмотр с дебаунсом при смене канала
  useEffect(() => {
    if (!channelId) { setPreview(null); return; }
    if (previewTimer.current) clearTimeout(previewTimer.current);
    setLoadingPreview(true);
    previewTimer.current = setTimeout(async () => {
      try {
        const p = await api.getPreview(account.id, Number(channelId));
        setPreview(p);
      } catch { setPreview(null); }
      finally { setLoadingPreview(false); }
    }, 400);
    return () => { if (previewTimer.current) clearTimeout(previewTimer.current); };
  }, [channelId, account.id]);

  async function handleBroadcast() {
    if (folderId === "" || channelId === "") return;
    setError("");
    setBroadcasting(true);
    try {
      await api.broadcast(account.id, Number(folderId), Number(channelId), loop, cycleDelay, delayMin, delayMax);
      onBroadcast();
    } catch (e) { setError(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBroadcasting(false); }
  }

  async function handleDelete() {
    if (!confirm(`Удалить аккаунт «${account.label}»?`)) return;
    await api.deleteAccount(account.id);
    onDeleted();
  }

  const mediaLabel: Record<string, string> = {
    text: "текст", photo: "фото", video: "видео",
    document: "файл", audio: "аудио", voice: "голос",
    sticker: "стикер", animation: "гиф",
  };

  return (
    <div className="card overflow-hidden">
      {/* Account header row */}
      <div className="flex items-center justify-between px-4 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          {/* Avatar */}
          <div className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center text-sm font-semibold border ${
            account.authorized
              ? "bg-violet-600/20 border-violet-500/30 text-violet-300"
              : "bg-white/5 border-white/10 text-white/30"
          }`}>
            {(Array.from((summary?.first_name || "").trim())[0] || Array.from(labelValue.trim())[0] || "?").toUpperCase()}
          </div>

          <div className="min-w-0">
            {/* Label (editable) */}
            {editingLabel ? (
              <input ref={labelInputRef} value={labelValue}
                onChange={(e) => setLabelValue(e.target.value)}
                onBlur={saveLabel}
                onKeyDown={(e) => { if (e.key === "Enter") saveLabel(); if (e.key === "Escape") { setLabelValue(account.label); setEditingLabel(false); } }}
                className="bg-transparent border-b border-violet-500 text-sm font-medium focus:outline-none w-32"
                autoFocus />
            ) : (
              <div className="flex items-center gap-1.5">
                <span
                  className="text-sm font-medium cursor-text hover:text-violet-300 transition-colors leading-tight"
                  onDoubleClick={() => { setEditingLabel(true); setTimeout(() => labelInputRef.current?.select(), 10); }}
                  title="Двойной клик для переименования"
                >
                  {labelValue}
                </span>
                {summary?.is_premium && (
                  <span className="text-[9px] bg-yellow-500/15 text-yellow-400 border border-yellow-500/20 px-1 py-0.5 rounded-full leading-none">✦</span>
                )}
              </div>
            )}
            {/* Telegram info */}
            {summary && (summary.first_name || summary.username) && (
              <p className="text-[11px] text-white/25 leading-tight truncate">
                {summary.first_name} {summary.last_name}
                {summary.username && <span className="text-white/20"> · @{summary.username}</span>}
              </p>
            )}
          </div>

          {/* Status dot */}
          <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${account.authorized ? "bg-emerald-400" : "bg-white/20"}`} />
        </div>
        <div className="flex items-center gap-3">
          {!account.authorized && (
            <button onClick={() => router.push(`/login?accountId=${account.id}`)}
              className="text-xs text-amber-400 hover:text-amber-300 transition-colors">
              Войти
            </button>
          )}
          {account.authorized && (
            <>
              <button onClick={() => router.push(`/profile/${account.id}`)}
                className="text-xs text-white/25 hover:text-violet-400 transition-colors">
                Профиль
              </button>
              <button onClick={toggleOpen}
                className="text-xs text-white/40 hover:text-white transition-colors">
                {open ? "Свернуть" : "Рассылка"}
              </button>
            </>
          )}
          <button onClick={handleDelete} className="text-xs text-white/20 hover:text-red-400 transition-colors">
            ✕
          </button>
        </div>
      </div>

      {/* Broadcast form */}
      {open && (
        <div className="border-t border-white/5 px-4 py-4 space-y-4">
          {loadingData ? (
            <div className="flex items-center gap-2 text-sm text-white/30">
              <div className="w-3.5 h-3.5 border-2 border-white/10 border-t-violet-500 rounded-full animate-spin" />
              Загружаем данные...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="label">Канал-источник</label>
                  <select value={channelId} onChange={(e) => setChannelId(Number(e.target.value))} className="select">
                    <option value="">— Выбрать —</option>
                    {channels.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="label">Папка</label>
                  <select value={folderId} onChange={(e) => setFolderId(Number(e.target.value))} className="select">
                    <option value="">— Выбрать —</option>
                    {folders.map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
                  </select>
                </div>
              </div>

              {/* Message preview */}
              {channelId !== "" && (
                <div className="rounded-xl bg-white/3 border border-white/8 px-3.5 py-3 min-h-[48px]">
                  {loadingPreview ? (
                    <div className="flex items-center gap-2 text-xs text-white/30">
                      <div className="w-3 h-3 border border-white/10 border-t-violet-500 rounded-full animate-spin" />
                      Загружаем сообщение...
                    </div>
                  ) : preview ? (
                    <div className="space-y-1">
                      <span className="text-[10px] text-white/25 uppercase tracking-widest">
                        Предпросмотр · {mediaLabel[preview.type] ?? preview.type}
                      </span>
                      <p className="text-sm text-white/70 line-clamp-2 leading-relaxed">
                        {preview.text || <span className="text-white/25 italic">Нет текста</span>}
                      </p>
                    </div>
                  ) : (
                    <span className="text-xs text-white/20">Выберите канал для предпросмотра</span>
                  )}
                </div>
              )}

              {/* Delay range */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-white/30">Задержка</span>
                <input type="number" min={1} max={3600} value={delayMin}
                  onChange={(e) => setDelayMin(Math.max(1, Number(e.target.value)))}
                  className="w-14 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60" />
                <span className="text-xs text-white/20">—</span>
                <input type="number" min={1} max={3600} value={delayMax}
                  onChange={(e) => setDelayMax(Math.max(delayMin, Number(e.target.value)))}
                  className="w-14 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60" />
                <span className="text-xs text-white/30">сек</span>
              </div>

              {/* Loop + cycle delay */}
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer" onClick={() => setLoop((v) => !v)}>
                  <div className={`w-8 h-4.5 rounded-full relative transition-colors ${loop ? "bg-violet-600" : "bg-white/10"}`}
                    style={{ height: "18px" }}>
                    <div className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all ${loop ? "left-[18px]" : "left-0.5"}`} />
                  </div>
                  <span className="text-xs text-white/50">Цикл</span>
                </label>

                {loop && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-white/30">Пауза</span>
                    <input
                      type="number" min={0} max={3600}
                      value={cycleDelay}
                      onChange={(e) => setCycleDelay(Math.max(0, Number(e.target.value)))}
                      className="w-16 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60"
                    />
                    <span className="text-xs text-white/30">сек</span>
                  </div>
                )}
              </div>

              <button onClick={handleBroadcast}
                disabled={broadcasting || folderId === "" || channelId === ""}
                className="btn-primary">
                {broadcasting ? "Запускаем..." : loop ? "Запустить цикл" : "Запустить рассылку"}
              </button>

              {error && (
                <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Campaign Panel ──────────────────────────────────────────────────

type JoinResult = { account_id: string; source_ok: boolean; joined: number; error: string | null };

function CampaignPanel({ accounts, onStarted }: { accounts: Account[]; onStarted: () => void }) {
  const authorized = accounts.filter((a) => a.authorized);
  const [open, setOpen] = useState(false);
  const [folderLink, setFolderLink] = useState("");
  const [sourceLink, setSourceLink] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [loop, setLoop] = useState(false);
  const [cycleDelay, setCycleDelay] = useState(0);
  const [delayMin, setDelayMin] = useState(4);
  const [delayMax, setDelayMax] = useState(12);

  const [joining, setJoining] = useState(false);
  const [starting, setStarting] = useState(false);
  const [results, setResults] = useState<JoinResult[] | null>(null);
  const [folderTitle, setFolderTitle] = useState("");
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [error, setError] = useState("");

  function toggle(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    // Сброс готовности рассылки при изменении набора аккаунтов
    setSourceId(null);
    setResults(null);
  }

  const ids = [...selected];
  const canJoin = ids.length > 0 && folderLink.trim() && sourceLink.trim() && !joining;
  const ready = sourceId !== null && folderTitle && ids.length > 0;

  async function handleJoin() {
    setError("");
    setJoining(true);
    setResults(null);
    try {
      const r = await api.campaignJoin(ids, folderLink.trim(), sourceLink.trim());
      setResults(r.results);
      setFolderTitle(r.folder_title);
      setSourceId(r.source_id);
      if (!r.folder_title) setError("Не удалось определить папку — проверь ссылку t.me/addlist/…");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка вступления");
    } finally {
      setJoining(false);
    }
  }

  async function handleStart() {
    if (!ready || sourceId === null) return;
    setError("");
    setStarting(true);
    try {
      await api.campaignStart(ids, folderTitle, sourceId, loop, cycleDelay, delayMin, delayMax);
      onStarted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка запуска");
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className="card overflow-hidden">
      <button onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-3.5 text-left">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
            📢
          </div>
          <div>
            <p className="text-sm font-medium">Кампания по папке</p>
            <p className="text-[11px] text-white/30 leading-tight">Вступление по ссылке + рассылка по кругу</p>
          </div>
        </div>
        <span className="text-xs text-white/40">{open ? "Свернуть" : "Открыть"}</span>
      </button>

      {open && (
        <div className="border-t border-white/5 px-4 py-4 space-y-4">
          {/* Links */}
          <div className="space-y-1.5">
            <label className="label">Ссылка на папку (t.me/addlist/…)</label>
            <input value={folderLink} onChange={(e) => { setFolderLink(e.target.value); setSourceId(null); setResults(null); }}
              placeholder="https://t.me/addlist/AbCdEf"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/60" />
          </div>
          <div className="space-y-1.5">
            <label className="label">Канал-источник (приватная ссылка)</label>
            <input value={sourceLink} onChange={(e) => { setSourceLink(e.target.value); setSourceId(null); setResults(null); }}
              placeholder="https://t.me/+AbCdEf"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/60" />
          </div>

          {/* Accounts multiselect */}
          <div className="space-y-1.5">
            <label className="label">Аккаунты ({ids.length})</label>
            {authorized.length === 0 ? (
              <p className="text-xs text-white/30">Нет авторизованных аккаунтов</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {authorized.map((a) => {
                  const on = selected.has(a.id);
                  return (
                    <button key={a.id} onClick={() => toggle(a.id)}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition-colors text-left ${
                        on ? "bg-violet-600/20 border-violet-500/40 text-violet-200" : "bg-white/5 border-white/10 text-white/50 hover:border-white/20"
                      }`}>
                      <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[10px] shrink-0 ${
                        on ? "bg-violet-500 border-violet-500 text-white" : "border-white/20"
                      }`}>{on ? "✓" : ""}</span>
                      <span className="truncate">{a.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button onClick={handleJoin} disabled={!canJoin}
            className="w-full bg-white/5 border border-white/10 hover:border-white/20 rounded-xl py-2.5 text-sm text-white/80 transition-colors disabled:opacity-40">
            {joining ? "Вступаем…" : "1 · Вступить в группы и источник"}
          </button>

          {/* Join results */}
          {results && (
            <div className="space-y-1.5">
              {folderTitle && (
                <p className="text-xs text-white/40">Папка: <span className="text-white/70">{folderTitle}</span></p>
              )}
              {results.map((r) => {
                const acc = accounts.find((a) => a.id === r.account_id);
                return (
                  <div key={r.account_id} className="flex items-center justify-between text-xs bg-white/3 rounded-lg px-3 py-1.5">
                    <span className="text-white/60 truncate">{acc?.label ?? r.account_id}</span>
                    {r.error ? (
                      <span className="text-red-400/80 truncate ml-2">{r.error}</span>
                    ) : (
                      <span className="text-emerald-400/90 shrink-0 ml-2">
                        {r.source_ok ? "источник ✓" : "источник ✕"} · +{r.joined} групп
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Delay + loop */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-white/30">Задержка</span>
            <input type="number" min={1} max={3600} value={delayMin}
              onChange={(e) => setDelayMin(Math.max(1, Number(e.target.value)))}
              className="w-14 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60" />
            <span className="text-xs text-white/20">—</span>
            <input type="number" min={1} max={3600} value={delayMax}
              onChange={(e) => setDelayMax(Math.max(delayMin, Number(e.target.value)))}
              className="w-14 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60" />
            <span className="text-xs text-white/30">сек</span>
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 cursor-pointer" onClick={() => setLoop((v) => !v)}>
              <div className={`rounded-full relative transition-colors ${loop ? "bg-violet-600" : "bg-white/10"}`}
                style={{ height: "18px", width: "32px" }}>
                <div className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all ${loop ? "left-[18px]" : "left-0.5"}`} />
              </div>
              <span className="text-xs text-white/50">Цикл</span>
            </label>
            {loop && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-white/30">Пауза</span>
                <input type="number" min={0} max={3600} value={cycleDelay}
                  onChange={(e) => setCycleDelay(Math.max(0, Number(e.target.value)))}
                  className="w-16 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-center text-white focus:outline-none focus:border-violet-500/60" />
                <span className="text-xs text-white/30">сек</span>
              </div>
            )}
          </div>

          <button onClick={handleStart} disabled={!ready || starting} className="btn-primary">
            {starting ? "Запускаем…" : loop ? "2 · Запустить цикл по кругу" : "2 · Запустить рассылку по кругу"}
          </button>

          {error && (
            <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">{error}</p>
          )}
        </div>
      )}
    </section>
  );
}

// ─── Task Card ───────────────────────────────────────────────────────

function TaskCard({ task, accounts, onUpdate }: {
  task: Task; accounts: Account[]; onUpdate: () => void;
}) {
  const account = accounts.find((a) => a.id === task.account_id);
  const progress = task.total > 0 ? (task.sent / task.total) * 100 : 0;
  const [stopping, setStopping] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const isActive = task.status === "running" || task.status === "waiting";

  const statusMap: Record<Task["status"], { label: string; color: string }> = {
    running: { label: task.loop ? `Цикл ${task.cycles + 1}` : "Выполняется", color: "text-violet-400" },
    waiting: { label: `Пауза ${task.cycle_delay}с`, color: "text-white/40" },
    done: { label: `Готово · ${task.cycles > 0 ? `${task.cycles} цикл` : ""}`, color: "text-emerald-400" },
    error: { label: "Ошибка", color: "text-red-400" },
    stopped: { label: "Остановлено", color: "text-white/30" },
  };

  const s = statusMap[task.status];

  async function handleStop() {
    setStopping(true);
    try { await api.cancelTask(task.id); onUpdate(); }
    finally { setStopping(false); }
  }

  return (
    <div className="card px-4 py-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {isActive && (
            <div className={`w-1.5 h-1.5 rounded-full ${task.status === "running" ? "bg-violet-400 animate-pulse" : "bg-white/20"}`} />
          )}
          <span className="text-sm font-medium">{account?.label ?? task.account_id}</span>
          {task.loop && task.cycles > 0 && (
            <span className="text-[10px] bg-violet-500/15 text-violet-400 border border-violet-500/20 px-1.5 py-0.5 rounded-full">
              ×{task.cycles}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className={`text-xs font-medium ${s.color}`}>{s.label}</span>
          {isActive && (
            <button onClick={handleStop} disabled={stopping}
              className="text-xs text-white/25 hover:text-red-400 transition-colors disabled:opacity-40">
              Стоп
            </button>
          )}
        </div>
      </div>

      {task.total > 0 && (
        <>
          <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
            <div className="h-full bg-gradient-to-r from-violet-600 to-indigo-500 rounded-full transition-all duration-700"
              style={{ width: `${progress}%` }} />
          </div>
          <div className="flex gap-4 text-xs text-white/30">
            <span>Всего <span className="text-white/70">{task.total}</span></span>
            <span>Отправлено <span className="text-emerald-400">{task.sent}</span></span>
            <span>Ошибок <span className="text-red-400/80">{task.failed}</span></span>
          </div>
        </>
      )}

      {task.status === "error" && task.detail && (
        <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          {task.detail}
        </p>
      )}

      {task.error_list?.length > 0 && (
        <div>
          <button onClick={() => setShowErrors((v) => !v)}
            className="text-xs text-white/30 hover:text-white/60 transition-colors">
            {showErrors ? "▲" : "▼"} Ошибок доставки: {task.error_list.length}
          </button>
          {showErrors && (
            <div className="mt-2 space-y-1 max-h-32 overflow-y-auto">
              {task.error_list.map((e, i) => (
                <div key={i} className="flex gap-2 text-xs bg-white/3 rounded-lg px-3 py-1.5">
                  <span className="text-white/30 font-mono shrink-0">{e.peer_id ?? "?"}</span>
                  <span className="text-red-400/70 truncate">{e.error}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
