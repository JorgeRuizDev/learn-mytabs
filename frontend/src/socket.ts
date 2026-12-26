import { io } from "socket.io-client";
import { baseURL } from "./app.ts";

/** Remote control of the player. Only with the server library. */
export function connectSocketIO() {
    return io(baseURL, {
        query: {
            clientType: "tabPlayer",
        },
        withCredentials: true,
    });
}
