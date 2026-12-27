/**
 * AureonCare Connect, installed-server side. Filled in with the relay (see docs/self-hosted/CONNECT.md).
 */
let state = { enabled: false };
const publicStatus = () => ({ enabled: Boolean(state.enabled), zoom: Boolean(state.enabled && state.zoom), whatsapp: Boolean(state.enabled && state.whatsapp) });
module.exports = { publicStatus };
