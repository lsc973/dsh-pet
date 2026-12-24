/** Bridge between the sandboxed pet UI and the main process. */
const { contextBridge, ipcRenderer } = require('electron')

/** Subscribe to one main→renderer event; returns an unsubscribe function. */
function listen(channel, listener) {
  const handler = (_event, ...args) => listener(...args)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.off(channel, handler)
}

contextBridge.exposeInMainWorld('petHost', {
  /** Move the window by a pointer delta. */
  drag: delta => ipcRenderer.invoke('pet:drag', delta),
  dragEnd: () => ipcRenderer.invoke('pet:dragEnd'),
  resetPosition: () => ipcRenderer.invoke('pet:resetPosition'),
  /** While a card is open the window must accept clicks; a bare pet can stay click-through. */
  setClickThrough: (through, options) => ipcRenderer.invoke('pet:setClickThrough', through, options),
  /** Main saw the cursor enter/leave the window: { hover: true, clientX, clientY } or { hover: false }. */
  onPointer: listener => listen('pet:pointer', listener),
  /** Ask main to re-read the OS cursor after the layout under a resting pointer changed. */
  probePointer: () => ipcRenderer.invoke('pet:pointer:probe'),
  quit: () => ipcRenderer.invoke('pet:quit'),
  openDsh: () => ipcRenderer.invoke('pet:openDsh'),
  /** Subscribe to session state pushed from the watcher / page bridge. */
  onState: listener => listen('pet:state', listener),
  /** Send a message typed on the pet to the current DSH conversation. Resolves {ok, message?}. */
  sendMessage: text => ipcRenderer.invoke('pet:sendMessage', text),
  /** A finished task wants a little celebration / error nudge. */
  onCelebrate: listener => listen('pet:celebrate', listener),
  /** Tray asked to open the chat composer. */
  onOpenChat: listener => listen('pet:open-chat', listener),
  testNotify: () => ipcRenderer.invoke('pet:testNotify'),

  /* ── appearance: themes, sprite-sheet animations, light/dark ── */
  /** All found appearance packs + the active selection. */
  getAppearance: () => ipcRenderer.invoke('pet:appearance:get'),
  /** Re-scan the theme and skin folders (call after dropping in a new pack). */
  refreshAppearance: () => ipcRenderer.invoke('pet:appearance:refresh'),
  /** Persist a selection: { theme?, skin?, mode?: 'auto'|'light'|'dark' }. */
  selectAppearance: patch => ipcRenderer.invoke('pet:appearance:select', patch),
  /** Open the themes ('themes') or sprite skins ('skins') folder in Explorer. */
  openAppearanceFolder: which => ipcRenderer.invoke('pet:appearance:openFolder', which),
  /** Selection changed (from this window or elsewhere). */
  onAppearance: listener => listen('pet:appearance-changed', listener),
  /** Tray asked for the theme picker. */
  onOpenAppearance: listener => listen('pet:open-appearance', listener),
  /** Tray asked to preview one animation state ('idle' | 'thinking' | ...). */
  onPreviewState: listener => listen('pet:preview-state', listener),

  /* ── walking on the taskbar ── */
  /** Current taskbar state: { mode: 'taskbar'|'ground', walking, direction, autoHide }. */
  getTaskbar: () => ipcRenderer.invoke('pet:taskbar:get'),
  /** Snap the pet's feet onto the taskbar. */
  enterTaskbar: () => ipcRenderer.invoke('pet:taskbar:enter'),
  /** Leave the taskbar and go back to the desktop. */
  leaveTaskbar: () => ipcRenderer.invoke('pet:taskbar:leave'),
  /** Start walking (±direction) or stop if it is already walking. */
  toggleWalk: direction => ipcRenderer.invoke('pet:taskbar:walk', direction),
  /** Tell main how tall the window must be in taskbar mode as cards open and close. */
  setTaskbarHeight: height => ipcRenderer.invoke('pet:taskbar:height', height),
  /** Taskbar mode / walking changed. */
  onTaskbarState: listener => listen('pet:taskbar-state', listener),
  /** Per-tick walk animation state (walking now? which way?). */
  onWalkState: listener => listen('pet:walk-state', listener),

  /* ── idle strolling ── */
  /** Debug/QA: feed a synthetic state into the main process exactly like the bridge does. */
  reportState: next => ipcRenderer.invoke('pet:state:inject', next),
  /** Tell main whether the pet is in use: { cardOpen, hover }. */
  reportIdle: info => ipcRenderer.invoke('pet:ui:idle', info),
  /** Is the automatic stroll enabled right now? */
  getIdleWalk: () => ipcRenderer.invoke('pet:idlewalk:get'),
  /** Turn the automatic stroll on/off (persisted). */
  setIdleWalk: enabled => ipcRenderer.invoke('pet:idlewalk:set', enabled),
})
