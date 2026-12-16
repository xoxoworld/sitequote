import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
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

function setup(tickets: (string | null)[]) {
  const fake = fakeSocket();
  const calls = {
    ready: vi.fn(),
    notification: vi.fn(),
    connection: vi.fn(),
  };
  const fetchTicket = vi.fn(async () => tickets.shift() ?? null);
  const stop = connectNotifications({
    url: "https://api.example.com",
    fetchTicket,
    createSocket: fake.create,
    onReady: calls.ready,
    onNotification: calls.notification,
    onConnectionChange: calls.connection,
  });
  return { fake, calls, fetchTicket, stop };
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

  it("passes the quote id of each notification", () => {
    const { fake, calls } = setup([]);
    fake.emit("notification", { quoteId: "q1" });
    expect(calls.notification).toHaveBeenCalledWith("q1");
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
