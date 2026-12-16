"use server";

import type { NotificationView, Page, UnreadCount } from "@sitequote/shared";
import { api } from "@/lib/api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The latest 20; empty when the API cannot answer (the bell then shows nothing new). */
export async function listNotifications(): Promise<NotificationView[]> {
  const result = await api<Page<NotificationView>>(
    "GET",
    "/notifications?limit=20",
  );
  return result.ok ? result.data.items : [];
}

/** 0 when the API cannot answer: a missing badge is better than a broken header. */
export async function unreadCount(): Promise<number> {
  const result = await api<UnreadCount>("GET", "/notifications/unread-count");
  return result.ok ? result.data.unread : 0;
}

export async function markRead(id: string): Promise<void> {
  // Server Actions are public endpoints: only a well-formed id reaches the API's URL.
  if (!UUID.test(id)) return;
  await api("POST", `/notifications/${id}/read`);
}

export async function markAllRead(): Promise<void> {
  await api("POST", "/notifications/read-all");
}
