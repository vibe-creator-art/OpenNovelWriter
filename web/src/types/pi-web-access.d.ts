// pi-web-access has no exports map or type declarations; ONW imports its bundled entry (plan §3.4).
declare module 'pi-web-access/dist/index.js' {
    import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'

    const webAccess: ExtensionFactory
    export default webAccess
}
