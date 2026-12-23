// main.js
// Electron main process: Crawl runs in its own window, not in a browser.
//   1. Starts the local server (server.js) inside this process. It serves the
//      game page and keeps the SmartSpectra link ready for later sprints.
//   2. Opens a full-screen window on that page.
//   3. Lets the page quit the app, toggles full screen with F11, and grants
//      the camera to our own page only.

'use strict';

const path = require('path');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const { start: startServer } = require('./server');

// The home screen plays cave ambience straight away, without a click first.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DEVTOOLS = process.env.CRAWL_DEVTOOLS === '1';
const WINDOWED = process.argv.includes('--windowed') || process.env.CRAWL_WINDOWED === '1';

let serverUrl = null;
const isOurPage = (url) => {
    try { return new URL(url).origin === new URL(serverUrl).origin; } catch { return false; }
};

function createWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 720,
        minWidth: 960,
        minHeight: 540,
        fullscreen: !WINDOWED,
        backgroundColor: '#000000',
        autoHideMenuBar: true,
        title: 'Crawl',
        show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
        },
    });
    win.setMenuBarVisibility(false);
    win.once('ready-to-show', () => win.show());

    // Only ever show our own local page.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
        if (!isOurPage(url)) event.preventDefault();
    });

    // F11 switches between full screen and a window.
    win.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'F11') {
            win.setFullScreen(!win.isFullScreen());
            event.preventDefault();
        }
    });

    // CRAWL_DEBUG=1: debug mode (the console prints the fear level every 5 s).
    win.loadURL(process.env.CRAWL_DEBUG === '1' ? serverUrl + '/?debug' : serverUrl);
    if (DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
}

// The Quit button on the home screen.
ipcMain.on('crawl:quit', (event) => {
    if (isOurPage(event.senderFrame && event.senderFrame.url)) app.quit();
});

app.whenReady().then(async () => {
    try {
        ({ url: serverUrl } = await startServer());
    } catch (err) {
        console.error(`Could not start the local server: ${err.message}`);
        app.quit();
        return;
    }
    console.log(`Crawl is running (local server ${serverUrl})`);

    // Camera (and later the optional microphone) and mouse lock, for our own page only.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        // media: the camera. pointerLock: the game grabs the mouse to look around.
        callback((permission === 'media' || permission === 'pointerLock') && isOurPage(url));
    });
    session.defaultSession.setPermissionCheckHandler((wc, permission, origin) =>
        (permission === 'media' || permission === 'pointerLock') && isOurPage(origin));

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
