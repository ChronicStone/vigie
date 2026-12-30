/** What a shop asks, with nothing behind it: a PostgreSQL that has no row and a Redis that has no key. */
const say = (type: string, body = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = say("Z", Buffer.from("I"));
const NOTHING = Buffer.concat([say("1"), say("2"), say("n"), say("C", Buffer.from("SELECT 0\0")), READY]);
const HELLO = Buffer.concat([say("R", Buffer.alloc(4)), READY]);

type Client = { rest: Buffer; isOpen: boolean };
const open = (socket: Bun.Socket<Client>) => void (socket.data = { rest: Buffer.alloc(0), isOpen: false });

export function startServers() {
  const postgres = Bun.listen<Client>({ hostname: "127.0.0.1", port: 0, socket: { open, data(socket, part) {
    const { data } = socket;
    let all = Buffer.concat([data.rest, part]);
    // Its first message has no type before its length.
    for (let from = data.isOpen ? 1 : 0; all.length >= from + 4 && all.length >= from + all.readInt32BE(from); from = 1) {
      const type = from ? String.fromCharCode(all[0]!) : "";
      all = all.subarray(from + all.readInt32BE(from));
      if (!from) socket.write(HELLO);
      if (type === "S") socket.write(NOTHING);
      data.isOpen = true;
    }
    data.rest = Buffer.from(all);
  } } });
  const redis = Bun.listen<Client>({ hostname: "127.0.0.1", port: 0, socket: { open, data(socket, part) {
    // Each command begins with how many words it has. They are short here, and come whole.
    for (const _ of part.toString().matchAll(/^\*\d+\r$/gm)) socket.write("$-1\r\n");
  } } });
  return { env: { SQL_PORT: String(postgres.port), REDIS_PORT: String(redis.port) }, stop: () => (postgres.stop(true), redis.stop(true)) };
}
