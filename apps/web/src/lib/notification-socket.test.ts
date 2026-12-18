import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HIDDEN_MS,
  connectNotifications,
  type CreateSocket,
  type SocketLike,
} from "./notification-socket";

type AuthFn = (cb: (data: object) => void) => void;

/** Records handlers and options; tests fire events by hand. */
function fakeSocket() {
  const handlers = new Map<string, (...args: never[]) => void>();
  let opts: { auth?: unknown } = {};
  let url = "";
  const socket = {
    on: vi.fn((event: string, fn: (...args: never[]) => void) => {
      handlers.set(event, fn);
      return socket;
    }),
    connect: vi.fn(() => socket),
    disconnect: vi.fn(() => socket),
  };
  const create: CreateSocket = (u, o) => {
    url = u;
    opts = o;
    return socket as unknown as SocketLike;
  };
  return {
    socket,
    create: vi.fn(create),
    url: () => url,
    emit: (event: string, ...args: unknown[]) =>
      (handlers.get(event) as (...a: unknown[]) => void)(...args),
    /** Runs the handshake's auth callback and returns what it sent. */
    auth: () =>
      new Promise<object>((resolve) => (opts.auth as AuthFn)(resolve)),
  };
}

/** A browser tab that tests hide and show. */
function fakeTab() {
  const listeners = new Set<() => void>();
  const tab = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: "visibilitychange", fn: () => void) =>
      void listeners.add(fn),
    removeEventListener: (_: "visibilitychange", fn: () => void) =>
      void listeners.delete(fn),
  };
  const set = (state: DocumentVisibilityState) => {
    tab.visibilityState = state;
    for (const fn of listeners) fn();
  };
  return {
    tab,
    listeners,
    hide: () => set("hidden"),
    show: () => set("visible"),
  };
}

function setup(tickets: (string | null)[]) {
  const fake = fakeSocket();
  const calls = {
    ready: vi.fn(),
    notification: vi.fn(),
    connection: vi.fn(),
  };
  const fetchTicket = vi.fn(async () => tickets.shift() ?? null);
  const page = fakeTab();
  const stop = connectNotifications({
    tab: page.tab,
    url: "https://api.example.com",
    fetchTicket,
    createSocket: fake.create,
    onReady: calls.ready,
    onNotification: calls.notification,
    onConnectionChange: calls.connection,
  });
  return { fake, calls, fetchTicket, stop, page };
}

describe("connectNotifications", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("creates the socket at the given URL right away, before any ticket", () => {
    const { fake, fetchTicket } = setup([]);
    expect(fake.create).toHaveBeenCalledTimes(1);
    expect(fake.url()).toBe("https://api.example.com");
    expect(fetchTicket).not.toHaveBeenCalled();
  });

  it("fetches a fresh ticket for every handshake", async () => {
    const { fake } = setup(["t1", "t2"]);
    expect(await fake.auth()).toEqual({ ticket: "t1" });
    expect(await fake.auth()).toEqual({ ticket: "t2" });
  });

  it("a failed ticket sends an empty one; the refusal is retried with backoff", async () => {
    const { fake, calls } = setup([null, "t2"]);
    expect(await fake.auth()).toEqual({ ticket: "" });
    fake.emit("disconnect", "io server disconnect");
    expect(calls.connection).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(999);
    expect(fake.socket.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
    expect(await fake.auth()).toEqual({ ticket: "t2" });
    fake.emit("disconnect", "io server disconnect");
    vi.advanceTimersByTime(1_999);
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(fake.socket.connect).toHaveBeenCalledTimes(2);
  });

  it("backoff stops growing at 30 s and resets once joined", () => {
    const { fake } = setup([]);
    // The eighth refusal in a row would wait 128 s without the cap.
    for (let i = 0; i < 8; i++) fake.emit("disconnect", "io server disconnect");
    vi.advanceTimersByTime(29_999);
    expect(fake.socket.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
    fake.socket.connect.mockClear();
    fake.emit("ready");
    fake.emit("disconnect", "io server disconnect");
    vi.advanceTimersByTime(1_000);
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
  });

  it("other disconnects are left to socket.io's own reconnection", () => {
    const { fake } = setup([]);
    fake.emit("disconnect", "transport close");
    vi.runAllTimers();
    expect(fake.socket.connect).not.toHaveBeenCalled();
  });

  it("every join reports ready, so the caller can resync after a reconnect", () => {
    const { fake, calls } = setup([]);
    fake.emit("ready");
    fake.emit("disconnect", "transport close");
    fake.emit("ready");
    expect(calls.ready).toHaveBeenCalledTimes(2);
    expect(calls.connection.mock.calls).toEqual([[true], [false], [true]]);
  });

  it("passes what each notification is about: a quote or a request", () => {
    const { fake, calls } = setup([]);
    fake.emit("notification", { quoteId: "q1" });
    fake.emit("notification", { requestId: "r1" });
    expect(calls.notification.mock.calls).toEqual([
      [{ quoteId: "q1" }],
      [{ requestId: "r1" }],
    ]);
  });

  it("a tab hidden for five minutes closes the socket, so the free server can sleep; showing it joins again", () => {
    const { fake, page } = setup([]);
    fake.emit("ready");
    page.hide();
    vi.advanceTimersByTime(HIDDEN_MS - 1);
    expect(fake.socket.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fake.socket.disconnect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(fake.socket.connect).not.toHaveBeenCalled();
    page.show();
    expect(fake.socket.connect).toHaveBeenCalledTimes(1);
  });

  it("a short look at another tab keeps the socket", () => {
    const { fake, page } = setup([]);
    page.hide();
    vi.advanceTimersByTime(HIDDEN_MS - 1);
    page.show();
    vi.advanceTimersByTime(HIDDEN_MS * 2);
    expect(fake.socket.disconnect).not.toHaveBeenCalled();
    expect(fake.socket.connect).not.toHaveBeenCalled();
  });

  it("a retry that was waiting does not reopen a hidden tab's socket", () => {
    const { fake, page } = setup([]);
    page.hide();
    vi.advanceTimersByTime(HIDDEN_MS - 500);
    fake.emit("disconnect", "io server disconnect");
    vi.advanceTimersByTime(60_000);
    expect(fake.socket.connect).not.toHaveBeenCalled();
  });

  it("after ten refusals in a row it stops asking until the tab is shown again", () => {
    const { fake, page } = setup([]);
    for (let i = 0; i < 10; i++) {
      fake.emit("disconnect", "io server disconnect");
      vi.advanceTimersByTime(30_000);
    }
    expect(fake.socket.connect).toHaveBeenCalledTimes(9);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(fake.socket.connect).toHaveBeenCalledTimes(9);
    page.hide();
    page.show();
    expect(fake.socket.connect).toHaveBeenCalledTimes(10);
  });

  it("stop also forgets the tab", () => {
    const { fake, page, stop } = setup([]);
    page.hide();
    stop();
    expect(page.listeners.size).toBe(0);
    vi.runAllTimers();
    expect(fake.socket.disconnect).toHaveBeenCalledTimes(1);
  });

  it("stop disconnects and cancels a pending retry", () => {
    const { fake, stop } = setup([]);
    fake.emit("disconnect", "io server disconnect");
    stop();
    expect(fake.socket.disconnect).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(fake.socket.connect).not.toHaveBeenCalled();
  });
});
