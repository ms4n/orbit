import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { ProjectDot } from "./Badge";
import { ProgressiveBlurBackdrop } from "./ProgressiveBlur";
import { useSidebar } from "../../hooks/useSidebar";

/**
 * Z2 Primary Flat Task Sheet: macOS native inset pane with a bottom feather.
 * `bottomMist` sets the phone feather: "dock" (default) mists the strip under
 * the floating tab bar and Voice Orb; "subtle" is a short fade for pages
 * without the dock (public board and report). Desktop always keeps the h-8 feather.
 */
export function TaskSheet({
  className,
  children,
  bottomMist = "dock",
  ...props
}: HTMLAttributes<HTMLElement> & { bottomMist?: "dock" | "subtle" }) {
  const dock = bottomMist === "dock";
  return (
    <div className="relative flex-1 h-full overflow-hidden md:rounded-[12px] surface-z2">
      <main
        className={cn(
          // Phones: scroll clear of the floating tab bar and the orb beside it.
          dock
            ? "h-full overflow-y-auto pb-[calc(var(--tabbar-bottom)+7.5rem)] md:pb-28"
            : "h-full overflow-y-auto pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] md:pb-28",
          className
        )}
        {...props}
      >
        {children}
      </main>
      {/* Bottom progressive feather so scrolling lists melt smoothly (below the z-30/z-40 dock). */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-20 md:h-8",
          dock ? "h-[calc(var(--tabbar-bottom)+5.5rem)]" : "h-[calc(env(safe-area-inset-bottom,0px)+2.5rem)]"
        )}
      >
        <ProgressiveBlurBackdrop direction="bottom" className={cn("top-0", dock && "pblur-ramp-dock")} />
      </div>
    </div>
  );
}

/** Multi-stop progressive-blur sticky view header */
export function StickyBlurHeader({
  children,
  className,
  innerClassName,
}: {
  children: ReactNode;
  className?: string;
  /** Overrides the content width so the header lines up with wider views. */
  innerClassName?: string;
}) {
  const { collapsed } = useSidebar();
  return (
    <header
      className={cn(
        "progressive-blur-top px-4 md:px-6 pt-[var(--header-top)] md:pt-7 pb-4 md:pb-6 transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        // With the sidebar hidden, keep clear of the fixed toggle in the window's corner.
        collapsed && "md:pl-14",
        className
      )}
    >
      <ProgressiveBlurBackdrop direction="top" />
      <div
        className={cn(
          "relative z-20 max-w-[760px] mx-auto transition-[max-width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          innerClassName
        )}
      >
        {children}
      </div>
    </header>
  );
}

/** Section header with subtle hairline divider */
export function SectionHeader({
  title,
  count,
  dotColor,
  className,
}: {
  title: string;
  count?: number;
  /** Optional project color dot shown before the title. */
  dotColor?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between px-2.5 md:px-3 pb-1.5 border-b border-[var(--border-hairline)]",
        className
      )}
    >
      <h2 className="orbit-section-header flex items-center gap-2">
        {dotColor && <ProjectDot color={dotColor} />}
        {title}
      </h2>
      {count !== undefined && (
        <span className="orbit-meta text-[var(--text-tertiary)]">{count}</span>
      )}
    </div>
  );
}

/** Z3 Frosted Floating Panel (Inspector / Side Sheet) */
export function FloatingPanel({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <aside className={cn("surface-z3 flex flex-col overflow-hidden", className)} {...props} />;
}
