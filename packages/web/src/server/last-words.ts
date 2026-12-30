/**
 * What waits when a server ends its process: Next.js does within a millisecond of being told to stop. Nothing may wait there, but
 * what is written on a socket that is open already is the system's at once, and leaves though the process is gone. The SDK does
 * the same with what it has.
 */
import type { Socket } from "node:net";
import { builtin, leftOut } from "./runtime.ts";

/** In bytes: what a socket takes at once, on every system that was tried. */
const MOST = 200_000;

/** Gives what opens the socket, to be called whenever something waits: whoever listens closes one that says nothing. */
export function lastWords({ url, key, take }: { url: string; key?: string; /** What waits, and does not any more. */ take: () => string[] }): () => void {
  const net = builtin("node:net");
  if (!net) return () => {};
  const { protocol, hostname, port, host, pathname } = new URL(url);
  const isSafe = protocol === "https:";
  const to = { host: hostname.replace(/^\[|\]$/g, ""), port: Number(port) || (isSafe ? 443 : 80) };
  let socket: Socket | undefined;
  process.on("exit", () => {
    if (!socket?.writable || socket.connecting) return;
    try {
      const last: string[] = [];
      let size = 0;
      // The last ones say what happened.
      for (const one of take().reverse()) {
        const weight = Buffer.byteLength(one) + 1;
        if (size + weight > MOST) break;
        size += weight;
        last.unshift(one);
      }
      if (last.length) socket.write(`POST ${pathname.replace(/\/$/, "")}/v1/events HTTP/1.1\r\nhost: ${host}\r\ncontent-type: application/x-ndjson\r\n${key ? `authorization: Bearer ${key}\r\n` : ""}content-length: ${size - 1}\r\n\r\n${last.join("\n")}`);
    } catch (error) {
      leftOut(error);
    }
  });
  return () => {
    if (socket) return;
    try {
      const opened = isSafe ? builtin("node:tls")!.connect({ ...to, ALPNProtocols: ["http/1.1"], ...(!net.isIP(to.host) && { servername: to.host }) }) : net.connect(to);
      socket = opened;
      const gone = () => void (socket === opened && (socket = undefined));
      opened.on("error", gone).on("close", gone).unref().resume();
    } catch (error) {
      leftOut(error);
    }
  };
}
