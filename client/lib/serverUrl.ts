// Where the game server is. In development the address is "localhost", which on a
// phone means the phone itself: when the page was opened from another address
// (e.g. http://192.168.x.x:3000), look for the server on that same machine.
function resolveServerUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SOCKET_URL ?? "";
  if (typeof window === "undefined" || !configured.startsWith("http://localhost")) return configured;
  return configured.replace("localhost", window.location.hostname);
}

export const SERVER_URL = resolveServerUrl();
