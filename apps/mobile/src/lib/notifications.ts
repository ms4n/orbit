import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { getLocalToday, type BootstrapPayload } from "@orbit/shared";

const PREF_KEY = "orbit.mobile.notifications.enabled";
const MAX_SCHEDULED = 40;
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function getNotificationsEnabled(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(PREF_KEY);
    return val === "true";
  } catch {
    return false;
  }
}

export async function setNotificationsEnabled(enabled: boolean): Promise<boolean> {
  if (enabled) {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== "granted") {
      await AsyncStorage.setItem(PREF_KEY, "false").catch(() => {});
      return false;
    }
    await AsyncStorage.setItem(PREF_KEY, "true").catch(() => {});
    return true;
  }

  await AsyncStorage.setItem(PREF_KEY, "false").catch(() => {});
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
  await Notifications.setBadgeCountAsync(0).catch(() => {});
  return false;
}

/**
 * Syncs native OS app icon badge count (today + overdue open tasks) and
 * schedules offline-capable local notifications for task reminders & timed tasks.
 */
export async function syncNativeRemindersAndBadge(bootstrap: BootstrapPayload): Promise<void> {
  const enabled = await getNotificationsEnabled();
  if (!enabled) return;

  const perm = await Notifications.getPermissionsAsync();
  if (perm.status !== "granted") return;

  const today = getLocalToday();
  const openTasks = bootstrap.tasks.filter((t) => !t.deletedAt && t.status === "open");
  const dueTodayOrOverdue = openTasks.filter(
    (t) => t.scheduledDate !== null && t.scheduledDate <= today
  ).length;

  await Notifications.setBadgeCountAsync(dueTodayOrOverdue).catch(() => {});

  // Rebuild scheduled notifications cleanly so edits/completions never fire stale alerts.
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});

  const now = Date.now();
  const horizon = now + FOURTEEN_DAYS_MS;
  const taskMap = new Map(openTasks.map((t) => [t.id, t]));
  const scheduled: Array<{ taskId: string; title: string; body: string; at: number }> = [];

  for (const r of bootstrap.reminders) {
    if (r.sentAt) continue;
    const task = taskMap.get(r.taskId);
    if (!task) continue;
    const at = Date.parse(r.remindAt);
    if (!Number.isFinite(at) || at <= now + 15_000 || at > horizon) continue;
    scheduled.push({
      taskId: task.id,
      title: "Orbit Reminder",
      body: task.title,
      at,
    });
  }

  // Also schedule tasks that have an explicit local scheduledDate + scheduledTime (HH:mm)
  for (const task of openTasks) {
    if (!task.scheduledDate || !task.scheduledTime) continue;
    const match = /^(\d{2}):(\d{2})/.exec(task.scheduledTime);
    if (!match) continue;
    const [year, month, day] = task.scheduledDate.split("-").map(Number);
    if (!year || !month || !day) continue;
    const at = new Date(year, month - 1, day, Number(match[1]), Number(match[2]), 0).getTime();
    if (!Number.isFinite(at) || at <= now + 15_000 || at > horizon) continue;
    if (scheduled.some((s) => s.taskId === task.id && Math.abs(s.at - at) < 60_000)) continue;
    scheduled.push({
      taskId: task.id,
      title: "Scheduled in Orbit",
      body: task.title,
      at,
    });
  }

  scheduled.sort((a, b) => a.at - b.at);

  for (const item of scheduled.slice(0, MAX_SCHEDULED)) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: item.title,
        body: item.body,
        sound: true,
        data: { taskId: item.taskId },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(item.at),
      },
    }).catch(() => {});
  }
}
