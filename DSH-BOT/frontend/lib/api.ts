const BASE = "http://localhost:8000";
const TOKEN_KEY = "dsh_panel_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
}

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    headers,
    ...options,
  });
  if (res.status === 401) {
    clearToken();
    if (typeof window !== "undefined") window.location.href = "/panel-login";
    throw new Error("Не авторизован");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail ?? "Ошибка запроса");
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export type Account = {
  id: string;
  label: string;
  api_id: number;
  api_hash: string;
  session_name: string;
  authorized: boolean;
};

export type Task = {
  id: string;
  account_id: string;
  status: "running" | "waiting" | "done" | "error" | "stopped";
  loop: boolean;
  cycle_delay: number;
  cycles: number;
  sent: number;
  failed: number;
  total: number;
  detail: string | null;
  error_list: { peer_id: number | null; error: string }[];
};

export type WarmStatusItem = {
  account_id: string;
  status: "warming" | "idle";
  last_action: { type: string; at: number } | null;
  stats: Record<string, number>;
  error: string | null;
  started_at: number;
};

export type ActivityEvent = {
  account_id: string;
  type: string;
  at: number;
};

export const api = {
  // Accounts
  getAccounts: () => req<Account[]>("/accounts"),
  addAccount: (api_id: number, api_hash: string, label: string) =>
    req<Account>("/accounts", {
      method: "POST",
      body: JSON.stringify({ api_id, api_hash, label }),
    }),
  renameAccount: (id: string, label: string) =>
    req<{ status: string }>(`/accounts/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ label }),
    }),

  importSession: (file: File, api_id: number, api_hash: string, label: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("api_id", String(api_id));
    form.append("api_hash", api_hash);
    form.append("label", label);
    const _t = getToken();
    return fetch(`${BASE}/accounts/import`, {
      method: "POST", body: form,
      headers: _t ? { "Authorization": `Bearer ${_t}` } : {},
    }).then(
      async (r) => {
        if (!r.ok) {
          const e = await r.json().catch(() => ({ detail: r.statusText }));
          throw new Error(e.detail ?? "Ошибка импорта");
        }
        return r.json() as Promise<Account & { authorized: boolean; name: string }>;
      }
    );
  },

  resetSessions: (account_ids: string[]) =>
    req<{ ok: string[]; failed: { account_id: string; reason: string }[] }>(
      "/accounts/reset-sessions",
      { method: "POST", body: JSON.stringify({ account_ids }) }
    ),

  applyPrivacy: (account_ids: string[]) =>
    req<{ ok: string[]; failed: { account_id: string; reason: string }[] }>(
      "/accounts/privacy",
      { method: "POST", body: JSON.stringify({ account_ids }) }
    ),

  autoUsernames: (account_ids: string[]) =>
    req<{ results: { account_id: string; status: string; username?: string; detail?: string }[] }>(
      "/accounts/usernames/auto",
      { method: "POST", body: JSON.stringify({ account_ids }) }
    ),

  joinChannels: (account_ids: string[], channels: string[]) =>
    req<{ results: { account_id: string; joined: number; failed: { channel: string; error: string }[] }[] }>(
      "/accounts/join-channels",
      { method: "POST", body: JSON.stringify({ account_ids, channels }) }
    ),

  deleteAccount: (id: string) =>
    req<void>(`/accounts/${id}`, { method: "DELETE" }),

  // Auth per account
  authStatus: (id: string) =>
    req<{ authorized: boolean }>(`/accounts/${id}/auth/status`),
  sendCode: (id: string, phone: string) =>
    req<{ status: string }>(`/accounts/${id}/auth/send-code`, {
      method: "POST",
      body: JSON.stringify({ phone }),
    }),
  signIn: (id: string, phone: string, code: string) =>
    req<{ status: string; name?: string }>(`/accounts/${id}/auth/sign-in`, {
      method: "POST",
      body: JSON.stringify({ phone, code }),
    }),
  checkPassword: (id: string, password: string) =>
    req<{ status: string; name?: string }>(`/accounts/${id}/auth/check-password`, {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  getLoginCode: (id: string) =>
    req<{
      found: boolean;
      code: string | null;
      at: number | null;
      text: string | null;
      age_sec: number | null;
    }>(`/accounts/${id}/auth/login-code`),

  // Data
  getFolders: (id: string) =>
    req<{ id: number; title: string }[]>(`/accounts/${id}/folders`),
  getChannels: (id: string) =>
    req<{ id: number; title: string; username: string }[]>(`/accounts/${id}/channels`),

  // Broadcast
  getSummary: (id: string) =>
    req<{ first_name: string; last_name: string; username: string; id: number | null; is_premium: boolean; photo_b64: string | null }>(
      `/accounts/${id}/summary`
    ),

  getProfile: (id: string) =>
    req<{
      id: number; first_name: string; last_name: string; username: string;
      bio: string; phone: string; photo_b64: string | null; estimated_reg: string;
      session_age_days: number | null; is_premium: boolean;
    }>(`/accounts/${id}/profile`),

  updateProfile: (
    id: string,
    data: { first_name?: string; last_name?: string; bio?: string }
  ) =>
    req<{ status: string }>(`/accounts/${id}/profile`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  setUsername: (id: string, username: string) =>
    req<{ status: string; username: string }>(`/accounts/${id}/username`, {
      method: "POST", body: JSON.stringify({ username }),
    }),

  setUsernameRandom: (id: string, prefix: string) =>
    req<{ status: string; username: string }>(`/accounts/${id}/username/random`, {
      method: "POST", body: JSON.stringify({ prefix }),
    }),

  setAvatar: (file: File, account_ids: string = "all") => {
    const form = new FormData();
    form.append("file", file);
    form.append("account_ids", account_ids);
    const _t2 = getToken();
    return fetch(`${BASE}/accounts/avatar`, {
      method: "POST", body: form,
      headers: _t2 ? { "Authorization": `Bearer ${_t2}` } : {},
    }).then((r) => r.json());
  },

  checkSpamblock: (id: string) =>
    req<{ status: string; message?: string; detail?: string }>(`/accounts/${id}/spamblock`),

  getPreview: (id: string, channel_id: number) =>
    req<{ text: string; type: string; date: string | null; message_id: number | null }>(
      `/accounts/${id}/preview?channel_id=${channel_id}`
    ),

  broadcast: (
    account_id: string, folder_id: number, channel_id: number,
    loop: boolean, cycle_delay: number, delay_min: number, delay_max: number
  ) =>
    req<{ task_id: string }>("/broadcast", {
      method: "POST",
      body: JSON.stringify({ account_id, folder_id, channel_id, loop, cycle_delay, delay_min, delay_max }),
    }),

  // Campaign (рассылка по папке-ссылке)
  campaignJoin: (account_ids: string[], folder_link: string, source_link: string) =>
    req<{
      results: { account_id: string; source_ok: boolean; joined: number; error: string | null }[];
      folder_title: string;
      source_id: number | null;
    }>("/campaign/join", {
      method: "POST",
      body: JSON.stringify({ account_ids, folder_link, source_link }),
    }),

  campaignStart: (
    account_ids: string[], folder_title: string, source_id: number,
    loop: boolean, cycle_delay: number, delay_min: number, delay_max: number
  ) =>
    req<{ task_id: string }>("/campaign/start", {
      method: "POST",
      body: JSON.stringify({ account_ids, folder_title, source_id, loop, cycle_delay, delay_min, delay_max }),
    }),

  // Warmup (прогрев)
  startWarmup: (account_ids: string[], settings: Record<string, number>) =>
    req<{ started: string[]; skipped: { account_id: string; reason: string }[] }>(
      "/warmup/start",
      { method: "POST", body: JSON.stringify({ account_ids, settings }) }
    ),

  stopWarmup: (account_ids: string[]) =>
    req<{ stopped: string[] }>("/warmup/stop", {
      method: "POST",
      body: JSON.stringify({ account_ids }),
    }),

  warmupStatus: () => req<WarmStatusItem[]>("/warmup/status"),

  warmupActivity: (limit = 50) =>
    req<ActivityEvent[]>(`/warmup/activity?limit=${limit}`),

  cancelTask: (id: string) =>
    req<void>(`/tasks/${id}`, { method: "DELETE" }),

  // Tasks
  getTasks: () => req<Task[]>("/tasks"),
  getTask: (id: string) => req<Task>(`/tasks/${id}`),

  // Panel Auth
  login: (password: string) =>
    req<{ status: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () =>
    req<{ status: string }>("/auth/logout", { method: "POST" }),
  authCheck: () => req<{ authorized: boolean }>("/auth/check"),
};
