import { EventEmitter } from 'node:events';

import { WireMeter, type EngineConn } from './wire-meter';

const fakeNet = (written = 0, read = 0) => ({ bytesWritten: written, bytesRead: read });

function websocketTransport(raw = fakeNet()) {
  return { name: 'websocket', socket: { _socket: raw }, on: jest.fn() } as never;
}

function pollingTransport() {
  const transport = Object.assign(new EventEmitter(), {
    name: 'polling', res: null as unknown, dataRes: null as unknown,
  });
  return transport;
}

function conn(transport: unknown) {
  const emitter = new EventEmitter();
  return Object.assign(emitter, { transport }) as unknown as EngineConn & EventEmitter;
}

const request = (method: string, contentLength?: string) => ({
  method, url: '/socket.io/?EIO=4&transport=polling&sid=abc', httpVersion: '1.1',
  rawHeaders: ['Host', 'a.test', ...(contentLength ? ['Content-Length', contentLength] : [])],
  headers: contentLength ? { 'content-length': contentLength } : {},
});

describe('WireMeter', () => {
  it('counts websocket bytes from when it started watching', () => {
    const raw = fakeNet(500, 200); // the handshake is already behind us
    const meter = new WireMeter(conn(websocketTransport(raw)));
    expect(meter.read()).toEqual({ sent: 0, received: 0 });
    raw.bytesWritten += 1234;
    raw.bytesRead += 99;
    expect(meter.read()).toEqual({ sent: 1234, received: 99 });
    expect(meter.ok).toBe(true);
  });

  it('counts each polling request and response once, and adds the websocket after an upgrade', () => {
    const transport = pollingTransport();
    const c = conn(transport);
    const meter = new WireMeter(c);

    // An upload of 40 bytes answered with "ok".
    const dataRes = Object.assign(new EventEmitter(), { _header: 'H'.repeat(100) });
    transport.dataRes = dataRes;
    const post = request('POST', '40');
    transport.emit('headers', { 'Content-Length': '2' }, post);
    expect(meter.read().sent).toBe(0); // counted once the response is written
    dataRes.emit('finish');

    // A poll answered with a 300 byte payload.
    const res = Object.assign(new EventEmitter(), { _header: 'H'.repeat(150) });
    transport.res = res;
    transport.emit('headers', { 'Content-Length': '300' }, request('GET'));
    res.emit('finish');

    const requestLine = (r: ReturnType<typeof request>) =>
      `${r.method} ${r.url} HTTP/1.1\r\n`.length + 2 +
      r.rawHeaders.reduce((n, part) => n + part.length + 2, 0);
    const polled = {
      sent: 100 + 2 + 150 + 300,
      received: requestLine(post) + 40 + requestLine(request('GET')),
    };
    expect(meter.read()).toEqual(polled);

    const raw = fakeNet(7000, 7000);
    c.emit('upgrade', websocketTransport(raw));
    raw.bytesWritten += 10;
    raw.bytesRead += 20;
    expect(meter.read()).toEqual({ sent: polled.sent + 10, received: polled.received + 20 });
  });

  it('reports itself unusable when the counters are missing', () => {
    const meter = new WireMeter(conn({ name: 'websocket', socket: {}, on: jest.fn() }));
    expect(meter.ok).toBe(false);
  });
});
