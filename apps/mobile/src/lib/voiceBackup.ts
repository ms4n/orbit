import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AssistantScreenContext } from "./assistantApi";

const BACKUP_KEY = "orbit.mobile.voice_backups.v1";
const MAX_CLIPS = 10;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface VoiceBackupClip {
  id: string;
  uri: string;
  idempotencyKey: string;
  screenContext: AssistantScreenContext;
  createdAt: string;
  error?: string;
}

export async function listVoiceBackups(): Promise<VoiceBackupClip[]> {
  try {
    const raw = await AsyncStorage.getItem(BACKUP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - SEVEN_DAYS_MS;
    return (parsed as VoiceBackupClip[]).filter((c) => Date.parse(c.createdAt) >= cutoff);
  } catch {
    return [];
  }
}

export async function saveVoiceBackup(clip: VoiceBackupClip): Promise<void> {
  const existing = await listVoiceBackups();
  const next = [clip, ...existing.filter((c) => c.id !== clip.id)].slice(0, MAX_CLIPS);
  await AsyncStorage.setItem(BACKUP_KEY, JSON.stringify(next)).catch(() => {});
}

export async function removeVoiceBackup(id: string): Promise<void> {
  const existing = await listVoiceBackups();
  await AsyncStorage.setItem(
    BACKUP_KEY,
    JSON.stringify(existing.filter((c) => c.id !== id))
  ).catch(() => {});
}
