import orbSvg from "./orbit-orb.svg?raw";
import "./voice.css";

// Inlined (not <img>) so CSS can start and stop the ring's spin. The file's
// own title is dropped: the button around the orb carries the label.
const markup = orbSvg
  .replace(/<title[\s\S]*?<\/title>|<desc[\s\S]*?<\/desc>/g, "")
  .replace(/role="img"\s*aria-labelledby="[^"]*"/, 'aria-hidden="true" focusable="false"')
  .replace('width="1024" height="1024"', 'width="100%" height="100%"')
  // Crop to the green circle (r=410 around 512), so the orb fills its button
  // and lines up edge to edge with the tab bar. The spinning ring may overhang.
  .replace('viewBox="0 0 1024 1024"', 'viewBox="102 102 820 820"');

export type OrbPhase = "idle" | "listening" | "thinking";

/** The green Orbit orb. Still when idle, spins while listening, spins fast while working. */
export function OrbitOrb({ phase, className }: { phase: OrbPhase; className?: string }) {
  return <span className={`orbit-orb ${className ?? ""}`} data-phase={phase} dangerouslySetInnerHTML={{ __html: markup }} />;
}
