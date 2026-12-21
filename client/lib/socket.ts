// socket.ts
import { io } from "socket.io-client";
import { getSessionToken } from "@/lib/accounts";
import { SERVER_URL } from "@/lib/serverUrl";

const socket = io(SERVER_URL, {
 withCredentials: true,
 // Read on every connect, so the server knows which account (if any) this is.
 auth: (cb) => cb({ token: getSessionToken() }),
 autoConnect: false, // opened on "Find Match" (see useMatchmaking.ts)
});



export default socket;
