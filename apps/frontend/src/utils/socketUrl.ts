const DEFAULT_BASE_URL = 'https://hoopslive.ch/vext';
const WS_PATH = '/ws';

export interface SocketUrlEnv {
    VITE_WEBSOCKET_URL?: string;
    VITE_API_URL?: string;
}

/**
 * Builds the WebSocket endpoint from the build environment.
 * Both variables are configured as the service base (e.g. `wss://hoopslive.ch/vext`),
 * so the `/ws` path is appended when missing: without it the server answers 404
 * and the launcher never receives live events.
 */
export function resolveSocketUrl(env: SocketUrlEnv): string {
    let base = (env.VITE_WEBSOCKET_URL || env.VITE_API_URL || DEFAULT_BASE_URL).trim();
    if (base.includes('onrender.com')) {
        base = DEFAULT_BASE_URL;
    }

    const wsBase = base.replace(/^http(s?):\/\//i, (_match, secure: string) => `ws${secure}://`).replace(/\/+$/, '');
    return wsBase.endsWith(WS_PATH) ? wsBase : `${wsBase}${WS_PATH}`;
}
