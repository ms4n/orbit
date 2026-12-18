import { REPORT_TYPE_LABELS, type ReportType } from "@orbit/shared";
import { Bug, Lightbulb, ListChecks, type IconComponent } from "./ui/Icon";
import type { PaletteKey } from "../lib/colors";
import { TYPE_SHORT_LABELS } from "../lib/teams";

/** How each item type looks everywhere: icon, tint and labels (Work item for "task"). */
export const TYPE_META: Record<ReportType, { icon: IconComponent; tint: PaletteKey; one: string; many: string; short: string; shortMany: string }> = {
  bug: { icon: Bug, tint: "red", ...REPORT_TYPE_LABELS.bug, short: TYPE_SHORT_LABELS.bug.one, shortMany: TYPE_SHORT_LABELS.bug.many },
  feature: {
    icon: Lightbulb,
    tint: "yellow",
    ...REPORT_TYPE_LABELS.feature,
    short: TYPE_SHORT_LABELS.feature.one,
    shortMany: TYPE_SHORT_LABELS.feature.many,
  },
  task: { icon: ListChecks, tint: "blue", ...REPORT_TYPE_LABELS.task, short: TYPE_SHORT_LABELS.task.one, shortMany: TYPE_SHORT_LABELS.task.many },
};
