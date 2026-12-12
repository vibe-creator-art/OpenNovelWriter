/** How often an open Agent stream gets a comment line, so a proxy does not cut it as idle. */
export const SSE_HEARTBEAT_MS = 15_000

const encoder = new TextEncoder()

/**
 * Write an SSE comment (`: ping`) every 15 seconds until the returned function is called. Clients
 * ignore comment lines; they keep the connection busy through a long tool call or a pending question.
 * `write` must not throw once the stream has closed.
 */
export function startSseHeartbeat(write: (chunk: Uint8Array) => void) {
    const timer = setInterval(() => write(encoder.encode(': ping\n\n')), SSE_HEARTBEAT_MS)
    return () => clearInterval(timer)
}
