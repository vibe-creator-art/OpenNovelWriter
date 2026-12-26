/** localhost, 127.x.x.x or ::1, also in the form an IPv4 client has on an IPv6 socket. */
const LOOPBACK = /^(localhost|(::ffff:)?127(\.\d{1,3}){3}|::1|\[::1\])$/i

function isLoopbackHost(host: string) {
    return LOOPBACK.test(host.replace(/:\d+$/, ''))
}

function isLoopbackOrigin(origin: string) {
    return URL.canParse(origin) && isLoopbackHost(new URL(origin).host)
}

/**
 * Whether a request was made on this machine to this machine. A web page the author has open is turned away by its
 * Origin, also when its domain was pointed at 127.0.0.1 (then the Host is that domain); a visitor through a reverse
 * proxy or a tunnel by the address it forwards. Next.js puts the socket's own address there when nothing else did.
 * These headers can be forged, so they come on top of the workspace's token and do not replace it.
 */
export function isLocalRequest(headers: Headers) {
    const origin = headers.get('origin')
    const hosts = [headers.get('host') ?? '', ...splitList(headers.get('x-forwarded-host'))]
    return hosts.every(isLoopbackHost)
        && splitList(headers.get('x-forwarded-for')).every((address) => LOOPBACK.test(address))
        && (origin === null || isLoopbackOrigin(origin))
}

function splitList(value: string | null) {
    return (value ?? '').split(',').map((item) => item.trim()).filter(Boolean)
}
