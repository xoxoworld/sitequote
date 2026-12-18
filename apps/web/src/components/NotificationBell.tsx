"use client";

import type { NotificationView } from "@sitequote/shared";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import {
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
} from "@/app/(staff)/notifications/actions";
import { formatDateTime } from "@/lib/format";
import { connectNotifications } from "@/lib/notification-socket";
import { notificationHref, notificationText } from "@/lib/notification-text";
import styles from "./NotificationBell.module.css";

/** A fresh single-use ticket from the web server, or null when signed out or unavailable. */
async function fetchTicket(): Promise<string | null> {
  try {
    const res = await fetch("/realtime/ticket", { method: "POST" });
    return res.ok ? ((await res.json()) as { ticket: string }).ticket : null;
  } catch {
    return null;
  }
}

/**
 * The bell in the staff header: unread count, the latest notifications, and a socket that
 * tells it when there is something new. `socketUrl` is the API as browsers reach it.
 */
export function NotificationBell({
  initialUnread,
  socketUrl,
}: {
  initialUnread: number;
  socketUrl: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [unread, setUnread] = useState(initialUnread);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationView[] | null>(null);
  // Whether the socket is joined (tests wait on it; nothing visible depends on it).
  const [connected, setConnected] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // What the socket handler needs to know now, kept current outside render.
  const live = useRef({ open, pathname });
  useEffect(() => {
    live.current = { open, pathname };
  }, [open, pathname]);

  const reload = useCallback(async () => {
    const [count, list] = await Promise.all([
      unreadCount(),
      live.current.open ? listNotifications() : null,
    ]);
    setUnread(count);
    if (list) setItems(list);
  }, []);

  useEffect(
    () =>
      connectNotifications({
        url: socketUrl,
        fetchTicket,
        createSocket: io,
        tab: document,
        // Anything sent while the socket was down is only in the database: count again.
        onReady: () => void reload(),
        onNotification: ({ quoteId, requestId }) => {
          void reload();
          const here = live.current.pathname;
          // The page showing what changed: the quote, or the request list a partner added to.
          if (
            (quoteId && here === `/quotes/${quoteId}`) ||
            (requestId && here === "/requests")
          )
            router.refresh();
        },
        onConnectionChange: setConnected,
      }),
    [socketUrl, reload, router],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next) setItems(await listNotifications());
  }

  async function follow(n: NotificationView) {
    setOpen(false);
    if (!n.readAt) {
      await markRead(n.id);
      setUnread((u) => Math.max(0, u - 1));
    }
    router.push(notificationHref(n));
  }

  async function readAll() {
    await markAllRead();
    setUnread(0);
    setItems(
      (list) =>
        list?.map((n) => ({
          ...n,
          readAt: n.readAt ?? new Date().toISOString(),
        })) ?? null,
    );
  }

  return (
    <div
      className={styles.root}
      ref={root}
      data-connected={connected || undefined}
    >
      <button
        type="button"
        className={styles.bell}
        aria-label={unread > 0 ? `알림, 안 읽음 ${unread}개` : "알림"}
        aria-expanded={open}
        onClick={() => void toggle()}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 3a6 6 0 0 0-6 6v3.6l-1.7 2.9A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.5L18 12.6V9a6 6 0 0 0-6-6Zm-2 15a2 2 0 0 0 4 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
        </svg>
        {unread > 0 && (
          <span className={styles.badge}>{unread > 99 ? "99+" : unread}</span>
        )}
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label="알림">
          <div className={styles.head}>
            <strong>알림</strong>
            <button
              type="button"
              className="button-quiet"
              onClick={() => void readAll()}
              disabled={unread === 0}
            >
              모두 읽음
            </button>
          </div>
          {items === null ? (
            <p className={styles.empty}>불러오는 중입니다.</p>
          ) : items.length === 0 ? (
            <p className={styles.empty}>새 알림이 없습니다.</p>
          ) : (
            <ul className={styles.list}>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    className={styles.item}
                    data-unread={n.readAt ? undefined : ""}
                    onClick={() => void follow(n)}
                  >
                    <span>{notificationText(n)}</span>
                    <time dateTime={n.createdAt} className="muted">
                      {formatDateTime(n.createdAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
