// Browser origins allowed to reach the HTTP API and the socket gateway.
// Outside production, any 192.168.x.x:3000 origin is also allowed so the
// client dev server can be opened from a phone on the same network.
export const corsOrigins: (string | RegExp)[] = [
  'http://localhost:3000',
  'https://vynix-kohl.vercel.app',
  'https://zentra-io.vercel.app',
  // itch.io serves uploaded games from these, not from itch.io itself.
  'https://html-classic.itch.zone',
  'https://html.itch.zone',
  ...(process.env.NODE_ENV === 'production'
    ? []
    : [/^http:\/\/192\.168\.\d{1,3}\.\d{1,3}:(3000|3100)$/, 'http://localhost:3100']),
];
