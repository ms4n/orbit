// Keep the local Worker and native process in their own groups. Quitting the
// window or interrupting pnpm also closes the Wrangler and workerd children.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const env = {
  ...process.env,
  ORBIT_URL: "http://localhost:8787",
  PATH: `${process.env.PATH}:${homedir()}/.cargo/bin`,
};
const children = new Set();
const shutdown = new AbortController();

function start(command, args = []) {
  const child = spawn(command, args, {
    cwd: import.meta.dirname,
    env,
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  children.add(child);
  return once(child, "exit").then(([code, signal]) => {
    children.delete(child);
    if (code !== 0) throw new Error(`${command} exited with ${signal ?? code}`);
  });
}

function stop() {
  shutdown.abort();
  for (const { pid } of children) {
    if (!pid) continue;
    try {
      process.kill(-pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") console.error(error.message);
    }
  }
  children.clear();
}

async function ready() {
  // Check the desktop migration too. The port can open before D1 is ready.
  for (let n = 0; n < 100; n++) {
    try {
      const response = await fetch("http://127.0.0.1:8787/auth/desktop", {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok && (await response.json()).protocol === 1) return;
    } catch {
      // Still starting.
    }
    await delay(300, undefined, { signal: shutdown.signal });
  }
  throw new Error("Local Orbit Worker did not become ready.");
}

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.once(signal, () => {
    stop();
    process.exit(1);
  });
}
try {
  // Refuse to attach to or stop another user's existing development server.
  const probe = createServer().listen(8787, "127.0.0.1");
  await once(probe, "listening");
  probe.close();
  const worker = start("./local-worker.sh").then(() => {
    throw new Error("Local Orbit Worker stopped unexpectedly.");
  });
  await Promise.race([worker, ready()]);
  await Promise.race([worker, start("cargo", ["run", "--locked"])]);
} catch (error) {
  console.error(error.code === "EADDRINUSE" ? "Port 8787 is already in use. Stop the other development server before running pnpm dev:native." : error.message);
  process.exitCode = 1;
} finally {
  stop();
}
