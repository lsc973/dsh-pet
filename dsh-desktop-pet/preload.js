/** Bridge between the sandboxed pet UI and the main process. */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('petHost', {
  /** Move the window by a pointer delta. */
  drag: delta => ipcRenderer.invoke('pet:drag', delta),
  dragEnd: () => ipcRenderer.invoke('pet:dragEnd'),
  resetPosition: () => ipcRenderer.invoke('pet:resetPosition'),
  /** While a card is open the window must accept clicks; a bare pet can stay click-through. */
  setClickThrough: through => ipcRenderer.invoke('pet:setClickThrough', through),
  quit: () => ipcRenderer.invoke('pet:quit'),
  openDsh: () => ipcRenderer.invoke('pet:openDsh'),
  /** Subscribe to session state pushed from the watcher / page bridge. */
  onState: listener => {
    const handler = (_event, state) => listener(state)
    ipcRenderer.on('pet:state', handler)
    return () => ipcRenderer.off('pet:state', handler)
  },
  /** Send a message typed on the pet to the current DSH conversation. Resolves {ok, message?}. */
  sendMessage: text => ipcRenderer.invoke('pet:sendMessage', text),
  /** A finished task wants a little celebration / error nudge. */
  onCelebrate: listener => {
    const handler = (_event, info) => listener(info)
    ipcRenderer.on('pet:celebrate', handler)
    return () => ipcRenderer.off('pet:celebrate', handler)
  },
  /** Tray asked to open the chat composer. */
  onOpenChat: listener => {
    const handler = () => listener()
    ipcRenderer.on('pet:open-chat', handler)
    return () => ipcRenderer.off('pet:open-chat', handler)
  },
  testNotify: () => ipcRenderer.invoke('pet:testNotify'),
})
