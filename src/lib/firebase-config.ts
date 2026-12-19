import { readFileSync } from "node:fs";
import path from "node:path";

export type FirebaseWebConfig = {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket: string;
  messagingSenderId: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
};

function readBundledFirebaseConfig(): Partial<FirebaseWebConfig> {
  const candidates = [
    new URL("../../firebase-applet-config.json", import.meta.url),
    path.resolve(process.cwd(), "firebase-applet-config.json"),
  ];
  for (const candidate of candidates) {
    try {
      const raw = readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object") {
        return parsed as Partial<FirebaseWebConfig>;
      }
    } catch {
      // Try next candidate path (e.g. serverless working directory)
    }
  }
  return {};
}

let cachedConfig: FirebaseWebConfig | null = null;

export function getFirebaseConfig(): FirebaseWebConfig {
  if (cachedConfig) return cachedConfig;
  const fileCfg = readBundledFirebaseConfig();
  cachedConfig = {
    projectId: process.env.FIREBASE_PROJECT_ID || fileCfg.projectId || "",
    appId: process.env.FIREBASE_APP_ID || fileCfg.appId || "",
    apiKey: process.env.FIREBASE_API_KEY || fileCfg.apiKey || "",
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || fileCfg.authDomain || "",
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || fileCfg.storageBucket || "",
    messagingSenderId:
      process.env.FIREBASE_MESSAGING_SENDER_ID || fileCfg.messagingSenderId || "",
    ...(fileCfg.firestoreDatabaseId
      ? { firestoreDatabaseId: fileCfg.firestoreDatabaseId }
      : {}),
    ...(fileCfg.measurementId ? { measurementId: fileCfg.measurementId } : {}),
    ...(fileCfg.oAuthClientId ? { oAuthClientId: fileCfg.oAuthClientId } : {}),
    ...(fileCfg.recaptchaSiteKey ? { recaptchaSiteKey: fileCfg.recaptchaSiteKey } : {}),
  };
  return cachedConfig;
}
