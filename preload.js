// preload.js
// The only things the game page can ask of the app. Runs sandboxed.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('crawl', {
    quit: () => ipcRenderer.send('crawl:quit'),
});
