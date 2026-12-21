// File: main.js

import pkg from 'electron';
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = pkg;
import path from 'path';
import fs from 'fs';
import Store from 'electron-store';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import squirrelStartup from 'electron-squirrel-startup';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

if (squirrelStartup) {
  app.quit();
}

const store = new Store({
  projectName: 'SocialMediaSentimentAnalyzer'
});

let mainWindow;
let pythonServer;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'src/index.html'));

  const outputDir = path.join(app.getPath('documents'), 'SocialMediaSentimentAnalyzer');
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  store.set('outputDirectory', outputDir);
  mainWindow.on('closed', () => { mainWindow = null; });
}

// Shared with the server and the window through the environment, so that only this app can use the server
process.env.SENTIMENT_APP_KEY = randomUUID();

// main.js
function startPythonServer() {
  // The installed app carries its own Python server; in development use the active environment
  const exe = process.platform === 'win32' ? '.exe' : '';
  const [command, args, cwd] = app.isPackaged
    ? [path.join(process.resourcesPath, 'server', `flask_server${exe}`), [], store.get('outputDirectory')]
    : [exe ? 'python' : 'python3', [path.join(__dirname, 'flask_server.py')], __dirname];

  // No shell: kill() would stop only the shell and leave Python holding port 5000.
  // The server reads .env from cwd.
  const serverProcess = spawn(command, args, { cwd, windowsHide: true });

  // Add error handling
  serverProcess.on('error', (err) => {
    console.error('Failed to start Python server:', err);
    if (mainWindow) {
        mainWindow.webContents.send('log-message', 
            `Python server failed to start: ${err.message}`, 'error');
    }
  });

  let serverStarted = false;

  serverProcess.stdout.on('data', (data) => {
    const output = data.toString();
    console.log(`Python server: ${output}`);
    if (mainWindow) {
      mainWindow.webContents.send('log-message', `Python server: ${output}`, 'info');
    }
  });

  serverProcess.stderr.on('data', (data) => {
    const error = data.toString();
    if (error.includes('Running on')) {
      serverStarted = true;
    }
    // Python logs everything to stderr, so this is not always an error
    console.error(`Python server: ${error}`);
    if (mainWindow) {
      mainWindow.webContents.send('log-message', `Python server: ${error}`, 'info');
    }
  });

  serverProcess.on('close', (code) => {
    console.log(`Python server exited with code ${code}`);
    if (!serverStarted) {
      console.error('Python server failed to start.');
      if (mainWindow) {
        mainWindow.webContents.send('log-message', `Python server failed to start (exit code ${code})`, 'error');
      }
    }
  });

  return serverProcess;
}


app.whenReady().then(() => {
  createWindow();
  pythonServer = startPythonServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('will-quit', () => {
  if (pythonServer) {
    pythonServer.kill();
  }
});

ipcMain.handle('open-save-dialog', async (event, options) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, options);
  return !canceled && filePath ? filePath : null;
});

ipcMain.handle('open-file-dialog', async (event, options) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, options);
  return !canceled && filePaths.length > 0 ? filePaths[0] : null;
});

// Add missing read-file handler
ipcMain.handle('read-file', async (event, filePath) => {
  try {
    const bytes = fs.readFileSync(filePath);
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder('windows-1252').decode(bytes); // a CSV file saved by Excel
    }
  } catch (error) {
    console.error('Error reading file:', error);
    throw error;
  }
});

// Add write-file handler for completeness
ipcMain.handle('write-file', async (event, filePath, data) => {
  try {
    fs.writeFileSync(filePath, data, 'utf8');
    return true;
  } catch (error) {
    console.error('Error writing file:', error);
    throw error;
  }
});


ipcMain.handle('show-folder-dialog', (event, options) =>
  dialog.showOpenDialog(mainWindow, { ...options, properties: ['openDirectory', 'createDirectory'] }));

ipcMain.handle('save-image', (event, filePath, dataUrl) =>
  fs.promises.writeFile(filePath, Buffer.from(dataUrl.split(',')[1], 'base64')));

ipcMain.on('open-file', (event, filePath) => shell.openPath(filePath));

// Print an HTML string to PDF in a hidden window that has no Node access or scripts
ipcMain.handle('export-pdf', async (event, { html, defaultPath }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath,
    filters: [{ name: 'PDF Files', extensions: ['pdf'] }]
  });
  if (canceled || !filePath) return null;

  const tempFile = path.join(app.getPath('temp'), `sentiment-report-${Date.now()}.html`);
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    await fs.promises.writeFile(tempFile, html, 'utf8');
    await win.loadFile(tempFile);
    await fs.promises.writeFile(filePath, await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true }));
    return filePath;
  } finally {
    win.destroy();
    await fs.promises.rm(tempFile, { force: true });
  }
});

ipcMain.handle('show-message-box', async (event, options) => {
  return await dialog.showMessageBox(mainWindow, options);
});

// Passwords and IDs, encrypted with the person's Windows account. Only this account on this computer can read them.
ipcMain.handle('load-secret', (event, name) => {
  const saved = store.get(`secrets.${name}`);
  if (!saved) return null;
  try {
    return JSON.parse(safeStorage.decryptString(Buffer.from(saved, 'base64')));
  } catch (error) {
    console.error(`Saved ${name} settings cannot be read:`, error.message); // copied from another computer or account
    return null;
  }
});

// Returns false when this computer cannot encrypt; then nothing is written
ipcMain.handle('save-secret', (event, name, value) => {
  if (value === null) {
    store.delete(`secrets.${name}`);
    return true;
  }
  if (!safeStorage.isEncryptionAvailable()) return false;
  store.set(`secrets.${name}`, safeStorage.encryptString(JSON.stringify(value)).toString('base64'));
  return true;
});

ipcMain.handle('get-output-directory', async () => {
  return store.get('outputDirectory');
});