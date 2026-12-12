"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createApi, requestForwarding } from "@/lib/api";
import type { TokenPair } from "@/lib/refresh";
import { safeNext } from "@/lib/safe-next";
import { apiUrl } from "@/lib/server-env";
import { clearSession, REFRESH_COOKIE, setSession } from "@/lib/session";

const anonymous = () => createApi({ baseUrl: apiUrl(), token: async () => undefined, forward: requestForwarding });

/** Returns an error message for the form, or redirects on success. */
export async function signIn(_prev: string | null, form: FormData): Promise<string | null> {
  const result = await anonymous()<TokenPair>("POST", "/auth/token", {
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  if (!result.ok) {
    if (result.status === 401 || result.status === 400) return "이메일 또는 비밀번호가 맞지 않습니다.";
    if (result.status === 429) return "로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.";
    return "지금은 로그인할 수 없습니다. 잠시 뒤 다시 시도하세요.";
  }
  setSession(await cookies(), result.data);
  redirect(safeNext(String(form.get("next") ?? "")));
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  const refreshToken = store.get(REFRESH_COOKIE)?.value;
  if (refreshToken) await anonymous()("POST", "/auth/token/revoke", { refreshToken });
  clearSession(store);
  redirect("/login");
}
