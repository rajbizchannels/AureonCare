// The setup and control windows' only way to reach the app: a short list of named requests.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

contextBridge.exposeInMainWorld('ac', {
  status: () => call('status'),
  defaults: () => call('defaults'),
  pickFile: (o) => call('pick-file', o),
  pickFolder: (o) => call('pick-folder', o),
  setupServer: (answers) => call('setup-server', answers),
  discover: () => call('discover'),
  probe: (address) => call('probe', address),
  setupClient: (server) => call('setup-client', server),
  openApp: () => call('open-app'),
  backupNow: () => call('backup-now'),
  backupOptions: (o) => call('backup-options', o),
  backups: () => call('backups'),
  restore: (o) => call('restore', o),
  setLan: (on) => call('set-lan', on),
  saveSmtp: (smtp) => call('save-smtp', smtp),
  openFolder: (which) => call('open-folder', which),
  setAutostart: (on) => call('set-autostart', on),
  forgetServer: () => call('forget-server'),
  retry: () => call('retry'),
  onProgress: (fn) => ipcRenderer.on('progress', (_e, p) => fn(p)),
  onStatus: (fn) => ipcRenderer.on('status', (_e, s) => fn(s)),
});
