/**
 * Asks an app `count` times, `perSecond` of them, in a process of its own: `bun ask.ts <port> <path> <count> <perSecond>`.
 * On bare sockets, since `fetch` costs more here than the app that is measured.
 */
const [port, path, count, perSecond] = [Number(process.argv[2]), process.argv[3]!, Number(process.argv[4]), Number(process.argv[5])];
const request = Buffer.from(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept: application/json\r\n\r\n`);
const times: number[] = [];
const wrong: string[] = [];
let asked = 0;
const done = Promise.withResolvers<void>();
type Line = { from: number; text: string };
const free: Bun.Socket<Line>[] = [];
const socket = {
  data(line: Bun.Socket<Line>, part: Buffer) {
    line.data.text += part.toString("latin1");
    const head = line.data.text.indexOf("\r\n\r\n");
    if (head < 0) return;
    const long = Number(/content-length: (\d+)/i.exec(line.data.text)?.[1]);
    if (long ? line.data.text.length < head + 4 + long : !line.data.text.endsWith("0\r\n\r\n")) return;
    if (!line.data.text.startsWith("HTTP/1.1 200")) wrong.push(line.data.text.slice(0, 300));
    times.push(performance.now() - line.data.from);
    line.data.text = "";
    free.push(line);
    if (times.length === count) done.resolve();
  },
  close(line: Bun.Socket<Line>) {
    // One that nobody used for a while is closed, as it should be.
    const at = free.indexOf(line);
    if (at >= 0) free.splice(at, 1);
    if (times.length < count && (at < 0 || !free.length)) done.reject(new Error("The app closed a connection."));
  },
};
for (let i = 0; i < 50; i++) free.push(await Bun.connect<Line>({ hostname: "127.0.0.1", port, data: { from: 0, text: "" }, socket }));

const began = performance.now();
const clock = setInterval(() => {
  const due = Math.min(count, ((performance.now() - began) / 1_000) * perSecond);
  while (asked < due && free.length) {
    const line = free.pop()!;
    line.data.from = performance.now();
    line.write(request);
    asked++;
  }
}, 2);
await done.promise;
clearInterval(clock);
times.sort((a, b) => a - b);
console.log(JSON.stringify({ half: times[count >> 1], late: times[Math.floor(count * 0.99)], took: performance.now() - began, wrong: wrong.slice(0, 1) }));
process.exit();

export {};
