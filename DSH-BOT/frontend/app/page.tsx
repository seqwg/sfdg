"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    api.authCheck()
      .then((r) => {
        if (!r.authorized) {
          router.replace("/panel-login");
          return;
        }
        return api.getAccounts().then((accounts) =>
          router.replace(accounts.length === 0 ? "/setup" : "/dashboard")
        );
      })
      .catch(() => router.replace("/panel-login"));
  }, [router]);

  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-6 h-6 border-2 border-zinc-500 border-t-white rounded-full animate-spin" />
    </div>
  );
}
