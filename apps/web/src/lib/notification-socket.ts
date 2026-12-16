import type { ManagerOptions, Socket, SocketOptions } from "socket.io-client";

export type SocketLike = Pick<Socket, "on" | "connect" | "disconnect">;
export type CreateSocket = (
  url: string,
  opts: Partial<ManagerOptions & SocketOptions>,
) => SocketLike;

/** Longest wait before asking again after the server refused or closed the socket. */
const MAX_RETRY_MS = 30_000;

/**
 * Opens the notification socket at `url` and keeps it open. Every handshake carries a
 * fresh single-use ticket; when none can be had, an empty one goes out, the server
 * closes the socket, and it is retried with backoff (1 s, 2 s, … up to 30 s).
 * `onReady` runs on every join, so the caller can resync whatever it missed.
 * Returns a function that closes it for good.
 */
export function connectNotifications(o: {
  url: string;
  fetchTicket: () => Promise<string | null>;
  createSocket: CreateSocket;
  onReady: () => void;
  onNotification: (quoteId: string) => void;
  onConnectionChange: (connected: boolean) => void;
}): () => void {
  let stopped = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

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
  socket.on("notification", ({ quoteId }: { quoteId: string }) =>
    o.onNotification(quoteId),
  );
  // The server closed it (a refused ticket, or the periodic re-check): come back later.
  // Other reasons are socket.io's own reconnection to handle.
  socket.on("disconnect", (reason) => {
    o.onConnectionChange(false);
    if (reason !== "io server disconnect" || stopped) return;
    failures += 1;
    clearTimeout(retry);
    retry = setTimeout(
      () => {
        if (!stopped) socket.connect();
      },
      Math.min(MAX_RETRY_MS, 1_000 * 2 ** (failures - 1)),
    );
  });

  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.disconnect();
  };
}
