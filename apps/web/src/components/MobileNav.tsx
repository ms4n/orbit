import { Calendar, Clock, Inbox, Plus, SunMedium, type IconComponent } from "./ui/Icon";
import type { ActiveRoute } from "./Sidebar";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { ProgressiveBlurBackdrop } from "./ui";

interface MobileNavProps {
  route: ActiveRoute;
  onSelectRoute: (route: ActiveRoute) => void;
  onQuickCapture: () => void;
}

export function MobileNav({ route, onSelectRoute, onQuickCapture }: MobileNavProps) {
  const items: Array<{
    key: "inbox" | "today" | "upcoming" | "waiting";
    label: string;
    icon: IconComponent;
    tint: PaletteKey;
  }> = [
    { key: "inbox", label: "Inbox", icon: Inbox, tint: "blue" },
    { key: "today", label: "Today", icon: SunMedium, tint: "orange" },
    { key: "upcoming", label: "Upcoming", icon: Calendar, tint: "red" },
    { key: "waiting", label: "Waiting", icon: Clock, tint: "purple" },
  ];

  return (
    <div className="md:hidden progressive-blur-bottom">
      <ProgressiveBlurBackdrop direction="bottom" />
      <div className="relative z-20 flex items-center justify-around px-3 pt-2 pb-2">
        {items.map((item) => {
          const Icon = item.icon;
          const active = route.kind === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectRoute({ kind: item.key })}
              style={{ color: active ? "var(--accent-primary)" : "var(--text-tertiary)" }}
              className="flex flex-col items-center gap-0.5 px-3 py-1 text-[11px] font-medium"
            >
              <Icon
                className="w-[18px] h-[18px]"
                strokeWidth={active ? 1.9 : 1.5}
                style={{ color: active ? paletteVar(item.tint) : undefined }}
              />
              {item.label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={onQuickCapture}
          aria-label="Quick capture"
          style={{
            backgroundColor: "var(--accent-primary)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.28), 0 6px 18px rgba(0,0,0,0.25)",
          }}
          className="w-10 h-10 rounded-full text-[var(--accent-contrast)] flex items-center justify-center active:scale-95 transition-transform"
        >
          <Plus className="w-5 h-5" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
