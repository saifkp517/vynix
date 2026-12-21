// socket.ts
import { io } from "socket.io-client";
import { getSessionToken } from "@/lib/accounts";

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL;
console.log("socketurl: ", SOCKET_URL)

const socket = io(SOCKET_URL, {
 withCredentials: true,
 // Read on every connect, so the server knows which account (if any) this is.
 auth: (cb) => cb({ token: getSessionToken() }),
 autoConnect: false, // opened on "Find Match" (see useMatchmaking.ts)
});



export default socket;
