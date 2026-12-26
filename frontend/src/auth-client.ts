import { baseURL } from "./app.ts";
import { serverMode } from "./library/store.ts";

/** Only for the server library with a login, so it is loaded when needed. */
export async function getAuthClient() {
    const { createAuthClient } = await import("better-auth/vue");
    return createAuthClient({ baseURL });
}

interface LoginStatus {
    /** Whether the server asks for a login at all (MYTABS_LOGIN) */
    loginEnabled: boolean;
    /** Always true when the login is disabled */
    loggedIn: boolean;
}

export async function getLoginStatus(): Promise<LoginStatus> {
    if (!serverMode) return { loginEnabled: false, loggedIn: true };
    try {
        const res = await fetch(baseURL + "/api/login-status", { credentials: "include" });
        if (res.ok) {
            return await res.json();
        }
    } catch (e) {
        console.error("Failed to get the login status", e);
    }
    return { loginEnabled: true, loggedIn: false };
}

export async function isLoggedIn() {
    return (await getLoginStatus()).loggedIn;
}
