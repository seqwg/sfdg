"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

type Mode = "phone" | "file";

export default function SetupPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("phone");
  const [label, setLabel] = useState("");
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [jsonNote, setJsonNote] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [from, setFrom] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  // Запоминаем откуда пришли и подставляем последние использованные API-ключи
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setFrom(params.get("from") ?? "");
    setApiId(localStorage.getItem("last_api_id") ?? "");
    setApiHash(localStorage.getItem("last_api_hash") ?? "");
  }, []);

  function rememberCreds() {
    localStorage.setItem("last_api_id", apiId);
    localStorage.setItem("last_api_hash", apiHash.trim());
  }

  // Авто-разбор .json от продавца: достаём app_id/app_hash и подставляем
  async function loadJson(f: File) {
    setJsonNote("");
    try {
      const data = JSON.parse(await f.text());
      const id = data.app_id ?? data.api_id ?? data.appId ?? data.apiId;
      const hash = data.app_hash ?? data.api_hash ?? data.appHash ?? data.apiHash;
      if (id != null) setApiId(String(id));
      if (hash != null) setApiHash(String(hash));
      if (!label.trim()) {
        const guess = data.phone ?? data.username ?? data.first_name ?? data.name;
        if (guess) setLabel(String(guess));
      }
      if (id != null && hash != null) {
        setJsonNote("✓ Ключи подставлены из JSON");
      } else {
        setJsonNote("В JSON не нашёл app_id/app_hash — впиши вручную");
      }
    } catch {
      setJsonNote("Не удалось прочитать JSON (это точно .json файл?)");
    }
  }

  function backTarget() {
    return from === "warmup" ? "/warmup" : "/dashboard";
  }

  async function handlePhone(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      rememberCreds();
      const account = await api.addAccount(Number(apiId), apiHash.trim(), label.trim());
      router.replace(`/login?accountId=${account.id}&from=${from}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }

  async function handleFile(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!file) {
      setError("Выбери файл .session");
      return;
    }
    setLoading(true);
    try {
      rememberCreds();
      await api.importSession(file, Number(apiId), apiHash.trim(), label.trim());
      router.replace(backTarget());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка импорта");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="w-full max-w-sm space-y-6">
        {/* Logo */}
        <div className="text-center space-y-1">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-violet-600/20 border border-violet-500/30 mb-2">
            <svg className="w-6 h-6 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 12 3.269 3.125A59.769 59.769 0 0 1 21.485 12 59.768 59.768 0 0 1 3.27 20.875L5.999 12Zm0 0h7.5" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold">Новый аккаунт</h1>
          <p className="text-sm text-white/40">
            Получи API на{" "}
            <a href="https://my.telegram.org/apps" target="_blank" rel="noreferrer"
              className="text-violet-400 hover:text-violet-300 transition-colors">
              my.telegram.org/apps
            </a>
          </p>
        </div>

        {/* Mode switch */}
        <div className="flex gap-1 bg-white/4 border border-white/8 rounded-xl p-1">
          <button
            type="button"
            onClick={() => { setMode("phone"); setError(""); }}
            className={`flex-1 text-xs font-medium rounded-lg px-3 py-2 transition-colors ${
              mode === "phone" ? "bg-violet-600/25 text-violet-200 border border-violet-500/30" : "text-white/45 hover:text-white border border-transparent"
            }`}
          >
            📱 По телефону
          </button>
          <button
            type="button"
            onClick={() => { setMode("file"); setError(""); }}
            className={`flex-1 text-xs font-medium rounded-lg px-3 py-2 transition-colors ${
              mode === "file" ? "bg-violet-600/25 text-violet-200 border border-violet-500/30" : "text-white/45 hover:text-white border border-transparent"
            }`}
          >
            📄 Файлом .session
          </button>
        </div>

        <form onSubmit={mode === "phone" ? handlePhone : handleFile} className="card p-6 space-y-4">
          <div className="space-y-1.5">
            <label className="label">Название аккаунта</label>
            <input type="text" placeholder="Например: Основной" value={label}
              onChange={(e) => setLabel(e.target.value)} required className="input" />
          </div>
          <div className="space-y-1.5">
            <label className="label">API ID</label>
            <input type="number" placeholder="12345678" value={apiId}
              onChange={(e) => setApiId(e.target.value)} required className="input" />
          </div>
          <div className="space-y-1.5">
            <label className="label">API Hash</label>
            <input type="text" placeholder="0123456789abcdef…" value={apiHash}
              onChange={(e) => setApiHash(e.target.value)} required className="input font-mono text-xs" />
          </div>

          {mode === "file" && (
            <>
              {/* JSON с ключами — необязательно, но удобно */}
              <div className="space-y-1.5">
                <label className="label">JSON с ключами (необязательно)</label>
                <button
                  type="button"
                  onClick={() => jsonInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 bg-white/5 border border-dashed border-white/15 hover:border-violet-500/50 rounded-xl px-4 py-2.5 text-sm text-white/60 hover:text-white transition-colors"
                >
                  <span>📋 Загрузить .json → ключи сами подставятся</span>
                </button>
                <input
                  ref={jsonInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) loadJson(f);
                  }}
                  className="hidden"
                />
                {jsonNote && (
                  <p className={`text-[11px] leading-snug ${jsonNote.startsWith("✓") ? "text-emerald-400" : "text-amber-400"}`}>
                    {jsonNote}
                  </p>
                )}
              </div>

              {/* Сам файл сессии */}
              <div className="space-y-1.5">
                <label className="label">Файл сессии (.session, формат Pyrogram)</label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 bg-white/5 border border-dashed border-white/15 hover:border-violet-500/50 rounded-xl px-4 py-3 text-sm text-white/60 hover:text-white transition-colors"
                >
                  {file ? (
                    <span className="text-violet-300 truncate">📄 {file.name}</span>
                  ) : (
                    <span>Выбрать файл…</span>
                  )}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".session"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
                <p className="text-[11px] text-white/30 leading-snug">
                  Нужен формат <b>.session Pyrogram</b>. Telethon и tdata пока не поддерживаются.
                </p>
              </div>
            </>
          )}

          <button type="submit" disabled={loading} className="btn-primary mt-2">
            {loading
              ? mode === "phone" ? "Добавляем..." : "Импортируем..."
              : mode === "phone" ? "Добавить и войти →" : "Импортировать сессию →"}
          </button>
        </form>

        {error && (
          <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
            {error}
          </p>
        )}

        <button
          onClick={() => router.replace(backTarget())}
          className="block w-full text-center text-xs text-white/30 hover:text-white/60 transition-colors"
        >
          ← Назад
        </button>
      </div>
    </div>
  );
}
