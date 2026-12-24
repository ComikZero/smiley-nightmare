import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.comikzero.smileynightmare",
  appName: "Smiley: Nightmare Dimension",
  webDir: "dist",
  android: {
    backgroundColor: "#050508",
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
