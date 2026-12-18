import type { ManagerOptions, Socket, SocketOptions } from "socket.io-client";

export type SocketLike = Pick<Socket, "on" | "connect" | "disconnect">;
export type CreateSocket = (
  url: string,
  opts: Partial<ManagerOptions & SocketOptions>,
) => SocketLike;

/** Longest wait before asking again after the server refused or closed the socket. */
const MAX_RETRY_MS = 30_000;
/** Refusals in a row (about three minutes) after which it stops asking: signed out, most likely. */
const MAX_REFUSALS = 10;
/** How long a tab may be hidden before its socket closes. */
export const HIDDEN_MS = 5 * 60_000;

export type Tab = {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
};

/**
 * Opens the notification socket at `url` and keeps it open. Every handshake carries a
 * fresh single-use ticket; when none can be had, an empty one goes out, the server
 * closes the socket, and it is retried with backoff (1 s, 2 s, … up to 30 s).
 * `onReady` runs on every join, so the caller can resync whatever it missed.
 * An open socket keeps the free API server awake, so a forgotten tab must not hold one: it
 * closes once the tab has been hidden for a while and opens again when the tab is shown.
 * Returns a function that closes it for good.
 */
export type NotificationAbout = { quoteId?: string; requestId?: string };

export function connectNotifications(o: {
  url: string;
  fetchTicket: () => Promise<string | null>;
  createSocket: CreateSocket;
  /** The page's document. */
  tab: Tab;
  onReady: () => void;
  /** What the notice is about: a quote, or a partner inquiry's request (stage 7). */
  onNotification: (about: NotificationAbout) => void;
  onConnectionChange: (connected: boolean) => void;
}): () => void {
  let stopped = false;
  let paused = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let hidden: ReturnType<typeof setTimeout> | undefined;

  const socket = o.createSocket(o.url, {
    transports: ["websocket"],
    reconnectionDelayMax: MAX_RETRY_MS,
    auth: (cb) => {
      void o
        .fetchTicket()
        .catch(() => null)
        .then((ticket) => cb({ ticket: ticket ?? "" }));
    },
  });
  socket.on("ready", () => {
    failures = 0;
    o.onConnectionChange(true);
    o.onReady();
  });
  socket.on("notification", (about: NotificationAbout) =>
    o.onNotification(about),
  );
  // The server closed it (a refused ticket, or the periodic re-check): come back later.
  // Other reasons are socket.io's own reconnection to handle.
  socket.on("disconnect", (reason) => {
    o.onConnectionChange(false);
    if (reason !== "io server disconnect" || stopped || paused) return;
    failures += 1;
    clearTimeout(retry);
    if (failures >= MAX_REFUSALS) {
      paused = true;
      return;
    }
    retry = setTimeout(
      () => {
        if (!stopped) socket.connect();
      },
      Math.min(MAX_RETRY_MS, 1_000 * 2 ** (failures - 1)),
    );
  });

  const onVisibility = () => {
    clearTimeout(hidden);
    if (o.tab.visibilityState === "hidden") {
      hidden = setTimeout(() => {
        paused = true;
        clearTimeout(retry);
        socket.disconnect();
      }, HIDDEN_MS);
    } else if (paused) {
      paused = false;
      failures = 0;
      socket.connect();
    }
  };
  o.tab.addEventListener("visibilitychange", onVisibility);
  onVisibility(); // It may start in a background tab.

  return () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(hidden);
    o.tab.removeEventListener("visibilitychange", onVisibility);
    socket.disconnect();
  };
}
