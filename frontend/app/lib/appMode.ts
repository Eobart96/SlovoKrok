export type AppMode = "personal" | "server";

/**
 * Build-time mode. `personal` is the owner's local app; `server` is the
 * public A1-only build. The server build sets NEXT_PUBLIC_APP_MODE=server.
 */
export const appMode: AppMode = process.env.NEXT_PUBLIC_APP_MODE === "server" ? "server" : "personal";

export const isServerMode = appMode === "server";
