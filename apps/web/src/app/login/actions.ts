"use server";

import { DEMO_EMAILS, DEMO_PASSWORD, ROLES } from "@sitequote/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createApi, requestForwarding } from "@/lib/api";
import type { TokenPair } from "@/lib/refresh";
import { safeNext } from "@/lib/safe-next";
import { apiUrl, demoEnabled } from "@/lib/server-env";
import { clearSession, REFRESH_COOKIE, setSession } from "@/lib/session";

const anonymous = () => createApi({ baseUrl: apiUrl(), token: async () => undefined, forward: requestForwarding });

/** Returns an error message for the form, or redirects on success. */
export async function signIn(_prev: string | null, form: FormData): Promise<string | null> {
  return startSession(String(form.get("email") ?? ""), String(form.get("password") ?? ""), String(form.get("next") ?? ""));
}

/** One click into a shared demo account (`role` is the button pressed). */
export async function signInAsDemo(_prev: string | null, form: FormData): Promise<string | null> {
  const role = ROLES.find((r) => r === form.get("role"));
  if (!demoEnabled() || !role) return "지금은 데모를 열 수 없습니다.";
  // The quotes show the whole flow at a glance, so a visitor starts there.
  return startSession(DEMO_EMAILS[role], DEMO_PASSWORD, String(form.get("next") || "/quotes"));
}

async function startSession(email: string, password: string, next: string): Promise<string | null> {
  const result = await anonymous()<TokenPair>("POST", "/auth/token", { email, password });
  if (!result.ok) {
    if (result.status === 401 || result.status === 400) return "이메일 또는 비밀번호가 맞지 않습니다.";
    if (result.status === 429) return "로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.";
    return "지금은 로그인할 수 없습니다. 잠시 뒤 다시 시도하세요.";
  }
  setSession(await cookies(), result.data);
  redirect(safeNext(next));
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  const refreshToken = store.get(REFRESH_COOKIE)?.value;
  if (refreshToken) await anonymous()("POST", "/auth/token/revoke", { refreshToken });
  clearSession(store);
  redirect("/login");
}
