import { createServer, type AddressInfo, type Socket } from "node:net";

/** A tiny mail server for tests: speaks just enough SMTP to accept messages and keeps them in memory. */
export async function smtpSink(port = 0) {
  const messages: { to: string; raw: string; text: string }[] = [], sockets = new Set<Socket>();
  const decode = (raw: string) => raw.replace(/=\r\n/g, "").replace(/(?:=[0-9A-F]{2})+/g, (m) => Buffer.from(m.replace(/=/g, ""), "hex").toString("utf8"));
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => {});
    let buffer = "", to = "", data = false;
    const say = (line: string) => socket.write(`${line}\r\n`);
    say("220 test ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const end = data ? buffer.indexOf("\r\n.\r\n") : buffer.indexOf("\r\n");
        if (end < 0) return;
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + (data ? 5 : 2));
        if (data) { data = false; messages.push({ to, raw: part, text: decode(part) }); say("250 queued"); continue; }
        const verb = part.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") say("250 test");
        else if (verb === "RCPT") { to = /<([^>]*)>/.exec(part)?.[1] ?? ""; say("250 ok"); }
        else if (verb === "DATA") { data = true; say("354 go ahead"); }
        else if (verb === "QUIT") { say("221 bye"); socket.end(); }
        else say("250 ok");
      }
    });
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`, messages,
    close: () => new Promise<void>((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}
