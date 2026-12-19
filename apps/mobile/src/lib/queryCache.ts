import AsyncStorage from "@react-native-async-storage/async-storage";
import type { BootstrapPayload, ReportsPayload } from "@orbit/shared";

const PREFIX = "orbit.mobile.cache.v1";

function cacheKey(bucket: "bootstrap" | "reports", email: string) {
  return `${PREFIX}:${bucket}:${email.trim().toLowerCase()}`;
}

export async function readCachedBootstrap(email: string): Promise<BootstrapPayload | undefined> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey("bootstrap", email));
    return raw ? (JSON.parse(raw) as BootstrapPayload) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeCachedBootstrap(email: string, data: BootstrapPayload): Promise<void> {
  try {
    await AsyncStorage.setItem(cacheKey("bootstrap", email), JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export async function readCachedReports(email: string): Promise<ReportsPayload | undefined> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey("reports", email));
    return raw ? (JSON.parse(raw) as ReportsPayload) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeCachedReports(email: string, data: ReportsPayload): Promise<void> {
  try {
    await AsyncStorage.setItem(cacheKey("reports", email), JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export async function clearAccountCache(email: string): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(cacheKey("bootstrap", email)).catch(() => {}),
    AsyncStorage.removeItem(cacheKey("reports", email)).catch(() => {}),
  ]);
}
