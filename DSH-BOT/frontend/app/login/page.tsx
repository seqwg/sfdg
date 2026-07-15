"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";

type Step = "phone" | "code" | "password";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const accountId = params.get("accountId") ?? "";
  const from = params.get("from") ?? "";
  const doneTarget = from === "warmup" ? "/warmup" : "/dashboard";
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Нет accountId — возвращаемся на старт (эффект, не во время рендера)
  useEffect(() => {
    if (!accountId) router.replace("/");
  }, [accountId, router]);

  if (!accountId) return null;

  const wrap = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try { await fn(); } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally { setLoading(false); }
  };

  const stepConfig: Record<Step, { icon: string; title: string; sub: string; form: React.ReactNode }> = {
    phone: {
      icon: "📱", title: "Введите номер", sub: "Код придёт в Telegram",
      form: (
        <form onSubmit={wrap(async () => { await api.sendCode(accountId, phone); setStep("code"); })} className="space-y-3">
          <input type="tel" placeholder="+7 900 000 00 00" value={phone}
            onChange={(e) => setPhone(e.target.value)} required className="input" autoFocus />
          <button type="submit" disabled={loading} className="btn-primary">
            {loading ? "Отправляем..." : "Отправить код"}
          </button>
        </form>
      ),
    },
    code: {
      icon: "🔑", title: "Код из Telegram", sub: "Введите код из приложения",
      form: (
        <form onSubmit={wrap(async () => {
          const r = await api.signIn(accountId, phone, code);
          if (r.status === "2fa_required") setStep("password");
          else router.replace(doneTarget);
        })} className="space-y-3">
          <input type="text" placeholder="12345" value={code}
            onChange={(e) => setCode(e.target.value)} required className="input text-center text-lg tracking-widest" autoFocus />
          <button type="submit" disabled={loading} className="btn-primary">
            {loading ? "Проверяем..." : "Войти"}
          </button>
        </form>
      ),
    },
    password: {
      icon: "🔐", title: "Двухфакторный пароль", sub: "Облачный пароль Telegram",
        form: (
        <form onSubmit={wrap(async () => { await api.checkPassword(accountId, password); router.replace(doneTarget); })} className="space-y-3">
          <input type="password" placeholder="Пароль" value={password}
            onChange={(e) => setPassword(e.target.value)} required className="input" autoFocus />
          <button type="submit" disabled={loading} className="btn-primary">
            {loading ? "Проверяем..." : "Подтвердить"}
          </button>
        </form>
      ),
    },
  };

  const steps: Step[] = ["phone", "code", "password"];
  const current = stepConfig[step];

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="w-full max-w-xs space-y-5">
        <div className="text-center">
          <span className="text-3xl">{current.icon}</span>
          <h1 className="text-lg font-semibold mt-2">{current.title}</h1>
          <p className="text-sm text-white/40 mt-0.5">{current.sub}</p>
        </div>

        <div className="card p-5 space-y-4">
          {current.form}
        </div>

        {error && (
          <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
            {error}
          </p>
        )}

        <div className="flex gap-1.5 justify-center">
          {steps.map((s, i) => (
            <div key={s} className={`h-1 rounded-full transition-all ${
              s === step ? "w-6 bg-violet-500" : i < steps.indexOf(step) ? "w-4 bg-violet-800" : "w-4 bg-white/10"
            }`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
