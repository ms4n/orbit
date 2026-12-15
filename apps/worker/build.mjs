// Bundles the server and the migration runner for Node. Workspace packages
// (@orbit/shared, TypeScript sources) go into the bundle; every other
// dependency stays an import, resolved from node_modules at runtime.
import { build } from "esbuild";

await build({
  entryPoints: ["src/server.ts", "src/migrate.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  logLevel: "info",
  plugins: [
    {
      name: "externalize-deps",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith("@orbit/") ? undefined : { path: args.path, external: true }
        );
      },
    },
  ],
});
