/** A mail server that takes every mail. `last` is what it answers once it has one: "451 later" is a server that says it did not. */
export function mailbox(last: () => string = () => "250 ok\r\n") {
  const mails: string[] = [];
  const server = Bun.listen<{ mail: string | null }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { mail: null };
        socket.write("220 mail\r\n");
      },
      data(socket, bytes) {
        const text = bytes.toString();
        if (socket.data.mail !== null) {
          socket.data.mail += text;
          if (!socket.data.mail.endsWith("\r\n.\r\n")) return;
          mails.push(socket.data.mail);
          socket.data.mail = null;
          socket.write(last());
        } else if (text.startsWith("DATA")) {
          socket.data.mail = "";
          socket.write("354 go\r\n");
        } else socket.write("250 ok\r\n");
      },
    },
  });
  return { mails, server };
}
