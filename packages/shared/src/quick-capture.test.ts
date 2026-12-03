import { describe, expect, it } from "vitest";
import { parseQuickCapture } from "./quick-capture";

const TODAY = "2026-12-04"; // Friday

describe("parseQuickCapture", () => {
  it("extracts project, labels, priority, dates, deadline, duration, and waiting", () => {
    const res = parseQuickCapture(
      "Follow up on Q1 headcount approval #ops @followup @exec p1 tom due:2026-12-15 30m !waiting",
      { todayIso: TODAY }
    );

    expect(res.title).toBe("Follow up on Q1 headcount approval");
    expect(res.projectQuery).toBe("ops");
    expect(res.labelNames).toEqual(["followup", "exec"]);
    expect(res.priority).toBe(1);
    expect(res.scheduledDate).toBe("2026-12-05");
    expect(res.deadline).toBe("2026-12-15");
    expect(res.estimatedMinutes).toBe(30);
    expect(res.status).toBe("waiting");
  });

  it("handles relative dates like in 3d, next mon, and Dec 12", () => {
    expect(parseQuickCapture("Renew passport in 3d", { todayIso: TODAY }).scheduledDate).toBe(
      "2026-12-07"
    );
    expect(parseQuickCapture("Sync with finance next mon", { todayIso: TODAY }).scheduledDate).toBe(
      "2026-12-07"
    );
    expect(parseQuickCapture("Submit talk CFP Dec 12 2h", { todayIso: TODAY })).toMatchObject({
      title: "Submit talk CFP",
      scheduledDate: "2026-12-12",
      estimatedMinutes: 120,
    });
  });

  it("keeps ambiguous words untouched in the title", () => {
    const res = parseQuickCapture("Review Mayberg memo about p50 latency", { todayIso: TODAY });
    expect(res.title).toBe("Review Mayberg memo about p50 latency");
    expect(res.priority).toBeNull();
    expect(res.scheduledDate).toBeNull();
  });

  it("allows dismissing individual parsed chips", () => {
    const initial = parseQuickCapture("Call recruiter mon p2", { todayIso: TODAY });
    const monToken = initial.tokens.find((t) => t.kind === "scheduledDate")!;
    const dismissed = parseQuickCapture("Call recruiter mon p2", {
      todayIso: TODAY,
      dismissedTokenIds: new Set([monToken.id]),
    });

    expect(dismissed.title).toBe("Call recruiter mon");
    expect(dismissed.scheduledDate).toBeNull();
    expect(dismissed.priority).toBe(2);
  });
});
