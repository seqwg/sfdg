"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, clearToken } from "@/lib/api";

const TABS = [
  { href: "/dashboard", label: "Рассылка", icon: "✈️" },
  { href: "/warmup", label: "Прогрев", icon: "🔥" },
];

export default function TopNav() {
  const pathname = usePathname();
  const router = useRouter();

  // Показываем переключатель только на основных рабочих экранах
  if (!TABS.some((t) => pathname === t.href)) return null;

  const handleLogout = async () => {
    try { await api.logout(); } catch {}
    clearToken();
    router.replace("/panel-login");
  };

  return (
    <div className="sticky top-0 z-30 backdrop-blur-md bg-[#080810]/70 border-b border-white/5">
      <div className="max-w-3xl mx-auto px-4 py-2.5 flex justify-center">
        <nav className="inline-flex items-center gap-1 bg-white/4 border border-white/8 rounded-xl p-1">
          {TABS.map((t) => {
            const active = pathname === t.href;
            return (
              <Link
                key={t.href}
                href={t.href}
                className={`flex items-center gap-1.5 text-xs font-medium rounded-lg px-3 py-1.5 transition-colors ${
                  active
                    ? "bg-violet-600/25 text-violet-200 border border-violet-500/30"
                    : "text-white/45 hover:text-white border border-transparent"
                }`}
              >
                <span className="text-sm leading-none">{t.icon}</span>
                {t.label}
              </Link>
            );
          })}
        </nav>
        <button
          onClick={handleLogout}
          className="text-xs text-white/30 hover:text-red-400 transition-colors px-2 py-1"
          title="Выйти"
        >
          Выйти
        </button>
      </div>
    </div>
  );
}
