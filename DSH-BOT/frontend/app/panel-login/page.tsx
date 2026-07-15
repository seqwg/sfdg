"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export default function PanelLoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.authCheck().then((r) => {
      if (r.authorized) router.replace("/dashboard");
    }).catch(() => {});
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.login(password);
      router.replace("/dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="w-full max-w-xs space-y-5">
        <div className="text-center">
          <span className="text-3xl">🔒</span>
          <h1 className="text-lg font-semibold mt-2">Вход в панель</h1>
          <p className="text-sm text-white/40 mt-0.5">Введите пароль</p>
        </div>

        <div className="card p-5 space-y-4">
          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="password"
              placeholder="Пароль"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="input text-center"
              autoFocus
            />
            <button type="submit" disabled={loading} className="btn-primary">
              {loading ? "Проверка..." : "Войти"}
            </button>
          </form>
          {error && (
            <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3">
              {error}
            </p>
          )}
        </div>

        <p className="text-center text-xs text-white/30">
          Пароль по умолчанию: admin
        </p>
      </div>
    </div>
  );
}
