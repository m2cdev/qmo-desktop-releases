import { contextBridge, ipcRenderer } from "electron"
contextBridge.exposeInMainWorld("qmo", {
  tab: {
    send: (m: Record<string, unknown>) => ipcRenderer.send("tab:send", m),
    onSignal: (fn: (m: Record<string, unknown>) => void) => { ipcRenderer.on("tab:signal", (_e, m) => fn(m)); return () => undefined },
  },
  log: (s: string) => ipcRenderer.send("log", s),
  save: (n: string, b: ArrayBuffer) => ipcRenderer.invoke("save", n, b),
  startTab: () => ipcRenderer.invoke("startTab"),
  done: (r: unknown) => ipcRenderer.send("done", r),
})
