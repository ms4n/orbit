// Makes the generated Xcode project open in Xcode 27 and archive for TestFlight.
//
// 1. expo-widgets and expo-sharing both add an "Info.plist" file to their target
//    groups. The xcode library reuses the first file reference for the second
//    group, and Xcode 27 rejects a file reference that has two parent groups
//    (the scheme list comes back empty). Each extra parent gets its own copy.
// 2. Extension targets get the app's team, marketing version and build number,
//    so all three targets sign with the same team and App Store Connect accepts
//    the upload.
//
// List this plugin first in app.config.ts: mods run in reverse order, so it
// runs after the expo-sharing and expo-widgets changes.
const { withXcodeProject } = require("expo/config-plugins");

function dedupeFileReferenceParents(project) {
  const objects = project.hash.project.objects;
  const fileRefs = objects.PBXFileReference ?? {};
  const groups = objects.PBXGroup ?? {};
  const seen = new Set();

  for (const group of Object.values(groups)) {
    if (!group || typeof group !== "object" || !Array.isArray(group.children)) continue;
    group.children = group.children.map((child) => {
      const ref = fileRefs[child.value];
      if (!ref || typeof ref !== "object") return child;
      if (!seen.has(child.value)) {
        seen.add(child.value);
        return child;
      }
      const copyId = project.generateUuid();
      fileRefs[copyId] = { ...ref };
      fileRefs[`${copyId}_comment`] = fileRefs[`${child.value}_comment`];
      return { value: copyId, comment: child.comment };
    });
  }
}

function alignTargetSettings(project, { teamId, version, buildNumber }) {
  const configs = project.hash.project.objects.XCBuildConfiguration ?? {};
  for (const buildConfig of Object.values(configs)) {
    const settings = buildConfig && typeof buildConfig === "object" ? buildConfig.buildSettings : null;
    if (!settings || !settings.PRODUCT_BUNDLE_IDENTIFIER) continue;
    if (teamId) settings.DEVELOPMENT_TEAM = teamId;
    if (version && settings.MARKETING_VERSION !== undefined) settings.MARKETING_VERSION = version;
    if (buildNumber && settings.CURRENT_PROJECT_VERSION !== undefined) {
      settings.CURRENT_PROJECT_VERSION = buildNumber;
    }
  }
}

module.exports = function withXcodeTargetFixes(config) {
  return withXcodeProject(config, (cfg) => {
    dedupeFileReferenceParents(cfg.modResults);
    alignTargetSettings(cfg.modResults, {
      teamId: cfg.ios?.appleTeamId,
      version: cfg.version,
      buildNumber: cfg.ios?.buildNumber ?? "1",
    });
    return cfg;
  });
};
