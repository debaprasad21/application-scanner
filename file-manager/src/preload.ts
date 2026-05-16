import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  openDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:openDirectory'),
  openFullDiskAccess: (): Promise<void> =>
    ipcRenderer.invoke('shell:openFullDiskAccess'),
});
