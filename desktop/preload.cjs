const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("yunqiDesktop", {
  platform: process.platform,
  desktop: true,
});
