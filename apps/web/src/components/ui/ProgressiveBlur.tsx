import { cn } from "./cn";

/**
 * 3-Stop 120fps Progressive Blur Ramp (4px -> 10px -> 20px).
 * Eliminates the harsh rectangular cutoff of a single backdrop-filter layer
 * so scrolling tasks dissolve organically under headers and mobile docks.
 */
export function ProgressiveBlurBackdrop({
  direction,
  className,
}: {
  direction: "top" | "bottom";
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        direction === "top" ? "pblur-ramp-top" : "pblur-ramp-bottom",
        className
      )}
    >
      <div className="pblur-layer pblur-l1" />
      <div className="pblur-layer pblur-l2" />
      <div className="pblur-layer pblur-l3" />
    </div>
  );
}
