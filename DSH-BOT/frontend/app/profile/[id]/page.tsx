"use client";

import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";

type Profile = {
  id: number;
  first_name: string;
  last_name: string;
  username: string;
  bio: string;
  phone: string;
  photo_b64: string | null;
  estimated_reg: string;
  session_age_days: number | null;
  is_premium: boolean;
};

type SpamStatus = { status: "clean" | "blocked" | "unknown" | "error" | "idle"; message?: string };

type LoginCode = {
  found: boolean;
  code: string | null;
  at: number | null;
  text: string | null;
  age_sec: number | null;
};

function timeAgoSec(sec: number): string {
  if (sec < 5) return "только что";
  if (sec < 60) return `${sec} сек назад`;
  const m = Math.floor(sec / 60);
  return `${m} мин назад`;
}

export default function ProfilePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [from, setFrom] = useState("");

  // Запоминаем, откуда пришли, чтобы «Назад» вёл обратно
  useEffect(() => {
    setFrom(new URLSearchParams(window.location.search).get("from") ?? "");
  }, []);
  const backTarget = from === "warmup" ? "/warmup" : "/dashboard";

  // Username
  const [usernameInput, setUsernameInput] = useState("");
  const [prefixInput, setPrefixInput] = useState("user");
  const [usernameLoading, setUsernameLoading] = useState(false);
  const [usernameMsg, setUsernameMsg] = useState("");

  // Профиль (имя/фамилия/био)
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [bio, setBio] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");

  // Avatar
  const fileRef = useRef<HTMLInputElement>(null);
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [avatarMsg, setAvatarMsg] = useState("");

  // Spamblock
  const [spam, setSpam] = useState<SpamStatus>({ status: "idle" });
  const [spamLoading, setSpamLoading] = useState(false);

  // Удаление аккаунта
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    api.getProfile(id)
      .then((p) => {
        setProfile(p);
        setUsernameInput(p.username);
        setFirstName(p.first_name);
        setLastName(p.last_name);
        setBio(p.bio);
      })
      .catch(() => setError("Не удалось загрузить профиль"))
      .finally(() => setLoading(false));
  }, [id]);

  async function handleSaveProfile() {
    setProfileLoading(true); setProfileMsg("");
    try {
      await api.updateProfile(id, { first_name: firstName, last_name: lastName, bio });
      setProfile((p) => p ? { ...p, first_name: firstName, last_name: lastName, bio } : p);
      setProfileMsg("✓ Профиль обновлён");
    } catch (e) {
      setProfileMsg(e instanceof Error ? e.message : "Ошибка");
    } finally { setProfileLoading(false); }
  }

  async function handleDelete() {
    if (!confirm(
      "Удалить аккаунт из панели?\n\n" +
      "Сессия будет удалена с этого сервера (сам аккаунт в Telegram не удаляется). " +
      "Чтобы вернуть — войди заново или импортируй .session."
    )) return;
    setDeleting(true);
    try {
      await api.deleteAccount(id);
      router.replace(backTarget);
    } catch (e) {
      setProfileMsg(e instanceof Error ? e.message : "Ошибка удаления");
      setDeleting(false);
    }
  }

  async function handleSetUsername() {
    setUsernameLoading(true); setUsernameMsg("");
    try {
      const r = await api.setUsername(id, usernameInput);
      setUsernameMsg(`✓ Установлен: @${r.username}`);
      setProfile((p) => p ? { ...p, username: r.username } : p);
    } catch (e) {
      setUsernameMsg(e instanceof Error ? e.message : "Ошибка");
    } finally { setUsernameLoading(false); }
  }

  async function handleRandomUsername() {
    setUsernameLoading(true); setUsernameMsg("");
    try {
      const r = await api.setUsernameRandom(id, prefixInput);
      setUsernameInput(r.username);
      setUsernameMsg(`✓ Установлен: @${r.username}`);
      setProfile((p) => p ? { ...p, username: r.username } : p);
    } catch (e) {
      setUsernameMsg(e instanceof Error ? e.message : "Ошибка");
    } finally { setUsernameLoading(false); }
  }

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarLoading(true); setAvatarMsg("");
    try {
      const r = await api.setAvatar(file, "all");
      setAvatarMsg(`✓ Установлено для ${r.ok} аккаунтов${r.failed ? `, ошибок: ${r.failed}` : ""}`);
    } catch (e) {
      setAvatarMsg(e instanceof Error ? e.message : "Ошибка");
    } finally { setAvatarLoading(false); }
  }

  async function handleSpamCheck() {
    setSpamLoading(true); setSpam({ status: "idle" });
    try {
      const r = await api.checkSpamblock(id);
      setSpam(r as SpamStatus);
    } catch { setSpam({ status: "error" }); }
    finally { setSpamLoading(false); }
  }

  if (loading) return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-5 h-5 border-2 border-white/10 border-t-violet-500 rounded-full animate-spin" />
    </div>
  );

  if (error || !profile) return (
    <div className="flex items-center justify-center min-h-screen">
      <p className="text-red-400">{error || "Профиль не найден"}</p>
    </div>
  );

  const spamColor = { clean: "text-emerald-400", blocked: "text-red-400", unknown: "text-white/40", error: "text-red-400", idle: "text-white/20" };
  const spamLabel = { clean: "Нет ограничений", blocked: "Спамблок!", unknown: "Нет ответа", error: "Ошибка", idle: "Не проверялось" };

  return (
    <div className="max-w-lg mx-auto px-4 py-8 space-y-6">
      {/* Back */}
      <button onClick={() => router.push(backTarget)}
        className="flex items-center gap-1.5 text-sm text-white/30 hover:text-white transition-colors">
        ← Назад
      </button>

      {/* Profile header */}
      <div className="card p-6 flex items-center gap-5">
        {profile.photo_b64 ? (
          <img src={`data:image/jpeg;base64,${profile.photo_b64}`}
            className="w-16 h-16 rounded-2xl object-cover border border-white/10" alt="avatar" />
        ) : (
          <div className="w-16 h-16 rounded-2xl bg-violet-600/20 border border-violet-500/20 flex items-center justify-center text-2xl">
            {Array.from((profile.first_name || "").trim())[0] ?? "?"}
          </div>
        )}
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-semibold text-base truncate">
              {profile.first_name} {profile.last_name}
            </h1>
            {profile.is_premium && (
              <span className="text-[10px] bg-yellow-500/15 text-yellow-400 border border-yellow-500/20 px-1.5 py-0.5 rounded-full shrink-0">
                Premium
              </span>
            )}
          </div>
          <div className="text-sm text-white/40">
            {profile.username ? `@${profile.username}` : <span className="text-white/20">нет юзернейма</span>}
          </div>
        </div>
      </div>

      {/* Info grid */}
      <div className="card p-5 grid grid-cols-2 gap-4">
        <InfoCell label="Telegram ID" value={String(profile.id)} mono />
        <InfoCell label="Телефон" value={profile.phone || "—"} mono />
        <InfoCell label="Регистрация" value={profile.estimated_reg} />
        <InfoCell label="Сессия" value={profile.session_age_days !== null ? `${profile.session_age_days} дн.` : "—"} />
      </div>

      <LoginCodeCard accountId={id} />

      {/* Spamblock */}
      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <p className="label">Спамблок</p>
          <span className={`text-xs font-medium ${spamColor[spam.status]}`}>
            {spamLabel[spam.status]}
          </span>
        </div>
        {spam.status === "blocked" && spam.message && (
          <p className="text-xs text-red-400/70 bg-red-500/10 rounded-lg px-3 py-2">{spam.message}</p>
        )}
        <button onClick={handleSpamCheck} disabled={spamLoading}
          className="w-full py-2 rounded-xl border border-white/10 hover:border-white/20 text-sm text-white/60 hover:text-white transition-all disabled:opacity-40">
          {spamLoading ? "Проверяем (~4 сек)..." : "Проверить через @SpamBot"}
        </button>
      </div>

      {/* Редактирование профиля */}
      <div className="card p-5 space-y-4">
        <p className="label">Данные профиля</p>
        <div className="space-y-2">
          <div className="flex gap-2">
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)}
              placeholder="Имя" className="input flex-1" maxLength={64} />
            <input value={lastName} onChange={(e) => setLastName(e.target.value)}
              placeholder="Фамилия" className="input flex-1" maxLength={64} />
          </div>
          <textarea value={bio} onChange={(e) => setBio(e.target.value)}
            placeholder="О себе (био)" rows={3} maxLength={70}
            className="input resize-none w-full" />
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-white/25">{bio.length}/70</span>
            <button onClick={handleSaveProfile} disabled={profileLoading}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-medium disabled:opacity-40 transition-all">
              {profileLoading ? "Сохраняем..." : "Сохранить"}
            </button>
          </div>
        </div>
        {profileMsg && (
          <p className={`text-xs ${profileMsg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}`}>
            {profileMsg}
          </p>
        )}
      </div>

      {/* Username */}
      <div className="card p-5 space-y-4">
        <p className="label">Юзернейм</p>
        <div className="space-y-2">
          <div className="flex gap-2">
            <input value={usernameInput} onChange={(e) => setUsernameInput(e.target.value)}
              placeholder="новый_юзернейм" className="input flex-1" />
            <button onClick={handleSetUsername} disabled={usernameLoading}
              className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-medium disabled:opacity-40 transition-all shrink-0">
              Сохранить
            </button>
          </div>
          <div className="flex gap-2 items-center">
            <input value={prefixInput} onChange={(e) => setPrefixInput(e.target.value)}
              placeholder="prefix" className="input w-32 text-xs font-mono" />
            <span className="text-white/20 text-sm">_XXXX</span>
            <button onClick={handleRandomUsername} disabled={usernameLoading}
              className="ml-auto px-3 py-2 rounded-xl border border-white/10 hover:border-violet-500/40 text-xs text-white/50 hover:text-violet-300 transition-all disabled:opacity-40">
              Рандомный
            </button>
          </div>
        </div>
        {usernameMsg && (
          <p className={`text-xs ${usernameMsg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}`}>
            {usernameMsg}
          </p>
        )}
      </div>

      {/* Avatar */}
      <div className="card p-5 space-y-3">
        <p className="label">Аватарка — устанавливается всем аккаунтам</p>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
        <button onClick={() => fileRef.current?.click()} disabled={avatarLoading}
          className="w-full py-2.5 rounded-xl border border-dashed border-white/15 hover:border-violet-500/40 text-sm text-white/40 hover:text-violet-300 transition-all disabled:opacity-40">
          {avatarLoading ? "Устанавливаем..." : "Выбрать фото и применить ко всем"}
        </button>
        {avatarMsg && (
          <p className={`text-xs ${avatarMsg.startsWith("✓") ? "text-emerald-400" : "text-red-400"}`}>
            {avatarMsg}
          </p>
        )}
      </div>

      {/* Danger zone */}
      <div className="card p-5 space-y-3 border-red-500/15">
        <p className="label text-red-400/70">Опасная зона</p>
        <p className="text-[11px] text-white/35 leading-snug">
          Удаляет сессию из панели. Сам аккаунт в Telegram не удаляется — можно
          войти заново или импортировать .session.
        </p>
        <button onClick={handleDelete} disabled={deleting}
          className="w-full py-2.5 rounded-xl border border-red-500/25 text-red-300/90 hover:border-red-500/50 hover:text-red-200 text-sm font-medium transition-all disabled:opacity-40">
          {deleting ? "Удаляем..." : "🗑 Удалить аккаунт из панели"}
        </button>
      </div>
    </div>
  );
}

function InfoCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="space-y-1">
      <p className="label">{label}</p>
      <p className={`text-sm text-white/70 truncate ${mono ? "font-mono" : ""}`}>{value}</p>
    </div>
  );
}

function LoginCodeCard({ accountId }: { accountId: string }) {
  const [data, setData] = useState<LoginCode | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function fetchCode() {
      try {
        const r = await api.getLoginCode(accountId);
        if (!cancelled) setData(r);
      } catch {
        if (!cancelled) setData(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchCode();
    const id = setInterval(fetchCode, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accountId]);

  async function copyCode() {
    if (!data?.code) return;
    try {
      await navigator.clipboard.writeText(data.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-center justify-between">
        <p className="label">Код для входа</p>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[10px] text-white/30">авто · 5 сек</span>
        </div>
      </div>

      <p className="text-[11px] text-white/35 leading-snug">
        Если входишь на другом устройстве — код придёт в чат Telegram этого аккаунта.
        Появится здесь автоматически (хранится ~10 мин).
      </p>

      {loading && !data ? (
        <div className="flex justify-center py-4">
          <div className="w-4 h-4 border-2 border-white/10 border-t-violet-500 rounded-full animate-spin" />
        </div>
      ) : data?.found && data.code ? (
        <div className="bg-[#0a0a12] border border-emerald-500/20 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-3xl font-mono font-bold tracking-[0.3em] text-emerald-300">
              {data.code}
            </span>
            <button
              onClick={copyCode}
              className="text-xs font-medium border border-white/10 hover:border-emerald-500/40 text-white/50 hover:text-emerald-300 rounded-lg px-3 py-1.5 transition-colors shrink-0"
            >
              {copied ? "✓ Скопировано" : "📋 Копировать"}
            </button>
          </div>
          {data.age_sec != null && (
            <p className="text-[10px] text-white/30">
              пришёл {timeAgoSec(data.age_sec)}
            </p>
          )}
        </div>
      ) : (
        <div className="bg-white/3 border border-dashed border-white/10 rounded-xl px-4 py-6 text-center">
          <p className="text-sm text-white/30">Пока нет свежего кода</p>
          <p className="text-[10px] text-white/20 mt-1">
            Запроси вход на другом устройстве — код появится здесь
          </p>
        </div>
      )}
    </div>
  );
}
