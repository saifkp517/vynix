import type { Socket as NetSocket } from 'node:net';

/**
 * Counts the bytes one engine.io connection (one browser tab) has sent and
 * received, without touching individual messages. Read it twice and subtract
 * to get the traffic in between.
 *
 * WebSocket: the byte counters Node already keeps on the TCP socket, read in
 * O(1). That is the real frame traffic: socket.io packet text, WebSocket frame
 * headers, and engine.io ping/pong. Not counted: the HTTP upgrade request and
 * its probe (counting starts once the upgrade is complete), and anything below
 * the server's own socket. If nginx terminates TLS in front of the server, TLS
 * records and TCP/IP headers (roughly 5 to 10 percent more on small packets)
 * are on the wire to the player but invisible here. perMessageDeflate is off
 * in socket.io by default; if it were on, these would be the compressed sizes,
 * as sent.
 *
 * Long polling: each HTTP request is counted once, when its response is
 * written (never per message): request line and headers as received, response
 * headers as sent, and the Content-Length bodies (compressed size if compressed).
 * Not counted: TCP/IP/TLS overhead, and a poll still waiting when the player leaves.
 *
 * A player on polling who upgrades is counted on both transports, once each.
 * Relies on engine.io/ws internals (`transport.socket._socket`, `res._header`);
 * `ok` turns false if the counters can't be found, and stats then store no
 * bandwidth rather than a wrong one.
 */
export class WireMeter {
  ok = true;
  private polled = { sent: 0, received: 0 };
  private ws: { raw: NetSocket; sent0: number; received0: number } | null = null;

  constructor(conn: EngineConn) {
    this.use(conn.transport);
    conn.on('upgrade', (transport) => this.use(transport));
  }

  read(): { sent: number; received: number } {
    const { raw, sent0, received0 } = this.ws ?? { raw: null, sent0: 0, received0: 0 };
    return {
      sent: this.polled.sent + (raw ? raw.bytesWritten - sent0 : 0),
      received: this.polled.received + (raw ? raw.bytesRead - received0 : 0),
    };
  }

  private use(transport: EngineTransport): void {
    if (transport.name === 'websocket') {
      const raw = transport.socket?._socket;
      if (raw) this.ws = { raw, sent0: raw.bytesWritten, received0: raw.bytesRead };
      else this.ok = false;
    } else if (transport.name === 'polling') {
      transport.on('headers', (headers, req) => {
        try {
          this.countHttp(transport, headers, req);
        } catch {
          this.ok = false;
        }
      });
    } else {
      this.ok = false;
    }
  }

  // Runs once per poll or per upload, just before the response is written.
  private countHttp(transport: EngineTransport, headers: Record<string, unknown>, req: HttpRequest): void {
    const upload = req.method === 'POST';
    this.polled.received +=
      requestHeadBytes(req) + (upload ? Number(req.headers['content-length'] ?? 0) : 0);

    const res = upload ? transport.dataRes : transport.res;
    const body = Number(headers['Content-Length'] ?? 0);
    res?.once('finish', () => {
      this.polled.sent += (res._header?.length ?? 0) + body;
    });
  }
}

function requestHeadBytes(req: HttpRequest): number {
  let bytes = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`.length + 2;
  for (const part of req.rawHeaders) bytes += part.length + 2; // "name: value\r\n" per pair
  return bytes;
}

// The parts of engine.io's objects used here (it is not a direct dependency).
interface HttpRequest {
  method: string;
  url: string;
  httpVersion: string;
  rawHeaders: string[];
  headers: Record<string, string | undefined>;
}
interface EngineTransport {
  name: string;
  socket?: { _socket?: NetSocket };
  res?: { _header?: string; once(event: 'finish', cb: () => void): unknown } | null;
  dataRes?: EngineTransport['res'];
  on(event: 'headers', cb: (headers: Record<string, unknown>, req: HttpRequest) => void): unknown;
}
export interface EngineConn {
  transport: EngineTransport;
  on(event: 'upgrade', cb: (transport: EngineTransport) => void): unknown;
}
