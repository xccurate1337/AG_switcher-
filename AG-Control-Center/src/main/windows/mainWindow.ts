import { BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

let mainWindow: BrowserWindow | null = null;

function resolvePreloadPath(): string {
  const candidates = [
    path.join(__dirname, '../preload/index.js'),
    path.join(__dirname, 'preload/index.js'),
    path.join(__dirname, 'preload.js'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return path.join(__dirname, '../preload/index.js');
}

function resolveProductionHtmlPath(): string {
  const candidates = [
    path.join(__dirname, '../../dist/index.html'),
    path.join(__dirname, '../dist/index.html'),
    path.join(__dirname, 'dist/index.html'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return path.join(__dirname, '../../dist/index.html');
}

export function createMainWindow(): BrowserWindow {
  const preloadPath = resolvePreloadPath();
  const iconCandidates = [
    path.join(__dirname, '../../build/icon.ico'),
    path.join(process.resourcesPath || '', 'build/icon.ico'),
  ];
  const iconPath = iconCandidates.find((p) => p && fs.existsSync(p));

  mainWindow = new BrowserWindow({
    title: 'AG Control Center',
    width: 1200,
    height: 800,
    minWidth: 950,
    minHeight: 650,
    resizable: true,
    show: false,
    ...(iconPath ? { icon: iconPath } : {}),
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(resolveProductionHtmlPath());
  }

  return mainWindow;
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}
