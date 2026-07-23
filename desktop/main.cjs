const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");

const APP_URL = process.env.YUNQI_APP_URL || "http://115.159.212.190";
const APP_ORIGIN = new URL(APP_URL).origin;

app.setPath("userData", path.join(app.getPath("appData"), "YunqiVideoDesktop"));
app.setPath("sessionData", path.join(app.getPath("appData"), "YunqiVideoDesktop", "session"));

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function isAllowedAppUrl(rawUrl) {
  try {
    return new URL(rawUrl).origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: "云栖视频",
    backgroundColor: "#0b0d10",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAppUrl(url)) {
      window.loadURL(url);
    } else {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (isAllowedAppUrl(url)) return;
    event.preventDefault();
    void shell.openExternal(url);
  });
  window.webContents.setUserAgent(`${window.webContents.getUserAgent()} YunqiVideoDesktop/${app.getVersion()}`);
  window.once("ready-to-show", () => window.show());
  void window.loadURL(APP_URL);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("second-instance", () => {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
