import { existsSync, readdirSync, statSync, watch } from "node:fs";
import { spawn } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const websiteRoot = resolve(root, "website");
const roboticsRoot = resolve(root, "..", "robotics-vision-shallot");
const publicRoot = resolve(root, "public");
const responseHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};
const watchedDirectories = ["website", "assets", "study/source", "study/assets", "study/webmeji"];
const watchedFiles = ["build.ts", "study/build-study.ts", "study/source/manifest.ts", "website/website.ts", "website/hero-sphere.ts", "study/study.css", "study/study.ts", "study/webmeji/config.ts", "study/webmeji/webmeji.ts"];
const staticWebsiteFiles = new Set(["robots.txt", "_headers", "LICENSE"]);
const polledStudyDirectories = ["study/source", "study/assets", "study/webmeji"];
const studyPollIntervalMs = 750;
let timer;
let studyPollTimer;
let studySnapshot = new Map();
let building = false;
let rebuildQueued = false;
let fullBuildQueued = false;
let websiteBuildQueued = false;
const pendingWebsiteCopies = new Set<string>();
const watchers = [];

function run(scriptPath, args = []) {
  return new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd: root, stdio: "inherit" });
    child.once("error", rejectRun);
    child.once("exit", (code) => code === 0 ? resolveRun() : rejectRun(new Error(`Command exited with code ${code}.`)));
  });
}

async function runBuild(full = false) {
  await run(resolve(root, "build.ts"), full ? [] : ["--preserve-study"]);
  if (full) await run(resolve(root, "study", "build-study.ts"));
}

function queueBuild(kind = "drain") {
  if (kind === "full") fullBuildQueued = true;
  else if (kind !== "drain") websiteBuildQueued = true;
  if (kind.startsWith("copy:")) pendingWebsiteCopies.add(kind.slice(5));
  if (building) {
    rebuildQueued = true;
    return;
  }

  building = true;
  void (async () => {
    try {
      if (fullBuildQueued) {
        fullBuildQueued = false;
        websiteBuildQueued = false;
        pendingWebsiteCopies.clear();
        await runBuild(true);
      } else {
        const files = [...pendingWebsiteCopies];
        pendingWebsiteCopies.clear();
        if (files.length) {
          for (const file of files) await copyFile(resolve(websiteRoot, file), resolve(root, "public", file));
        }
        if (websiteBuildQueued) {
          websiteBuildQueued = false;
          await runBuild();
        }
      }
      console.log("Build complete; refresh the browser to see the latest changes.");
    } catch (error) {
      console.error(`Build failed: ${error.message}`);
    } finally {
      building = false;
      if (rebuildQueued) {
        rebuildQueued = false;
        queueBuild(fullBuildQueued ? "full" : "website");
      }
    }
  })();
}

function scheduleBuild(kind) {
  if (kind === "full") fullBuildQueued = true;
  else websiteBuildQueued = true;
  if (kind.startsWith("copy:")) pendingWebsiteCopies.add(kind.slice(5));
  clearTimeout(timer);
  timer = setTimeout(() => queueBuild(), 200);
}

function onWebsiteChange(_eventType, filename) {
  if (!filename) return scheduleBuild("full");
  const relativePath = String(filename).split("\\").join("/");
  if (relativePath === "hidden/robotic-arm" || relativePath.startsWith("hidden/robotic-arm/")) return;
  if (relativePath === "hidden" || relativePath.startsWith("hidden/")) return scheduleBuild("website");
  if (!relativePath.includes("/") && staticWebsiteFiles.has(relativePath)) {
    return scheduleBuild(`copy:${relativePath}`);
  }
  if (relativePath === "index.html" || relativePath === "website.css" || relativePath.startsWith("assets/")) {
    return scheduleBuild("website");
  }
  // Other site inputs (including routes and build logic) can affect files copied by the full build.
  scheduleBuild("full");
}

function onRoboticsChange(_eventType, filename) {
  if (!filename) return scheduleBuild("full");
  const relativePath = String(filename).split("\\").join("/");
  if (relativePath.startsWith("node_modules/") || relativePath.startsWith("website/hidden/")) return;
  scheduleBuild("full");
}

function startWatching() {
  for (const directory of watchedDirectories) {
    const path = resolve(root, directory);
    if (!existsSync(path)) continue;
    const watcher = watch(path, { recursive: true }, directory === "website"
      ? onWebsiteChange
      : directory === "assets" ? () => scheduleBuild("website") : () => scheduleBuild("full"));
    watcher.on("error", (error) => console.error(`Watcher error for ${directory}: ${error.message}`));
    watchers.push(watcher);
  }
  for (const file of watchedFiles) {
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    const watcher = watch(path, () => scheduleBuild("full"));
    watcher.on("error", (error) => console.error(`Watcher error for ${file}: ${error.message}`));
    watchers.push(watcher);
  }
  for (const directory of ["src", "public"]) {
    const path = resolve(roboticsRoot, directory);
    if (!existsSync(path)) continue;
    const watcher = watch(path, { recursive: true }, onRoboticsChange);
    watcher.on("error", (error) => console.error(`Watcher error for robotics ${directory}: ${error.message}`));
    watchers.push(watcher);
  }
  for (const file of ["index.html", "vite.config.ts", "package.json"]) {
    const path = resolve(roboticsRoot, file);
    if (!existsSync(path)) continue;
    const watcher = watch(path, onRoboticsChange);
    watcher.on("error", (error) => console.error(`Watcher error for robotics ${file}: ${error.message}`));
    watchers.push(watcher);
  }
}

function snapshotStudyFiles() {
  const snapshot = new Map();
  const visit = (path) => {
    let entries;
    try {
      entries = readdirSync(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const entryPath = resolve(path, entry.name);
      if (entry.isDirectory()) {
        visit(entryPath);
      } else if (entry.isFile()) {
        try {
          const stat = statSync(entryPath);
          snapshot.set(entryPath, `${stat.size}:${stat.mtimeMs}`);
        } catch {
          // A file can disappear between the directory read and stat call.
        }
      }
    }
  };

  for (const directory of polledStudyDirectories) {
    const path = resolve(root, directory);
    if (existsSync(path)) visit(path);
  }
  return snapshot;
}

function pollStudySources() {
  const nextSnapshot = snapshotStudyFiles();
  const changed = nextSnapshot.size !== studySnapshot.size
    || [...nextSnapshot].some(([path, signature]) => studySnapshot.get(path) !== signature);
  studySnapshot = nextSnapshot;
  if (changed) scheduleBuild("full");
}

async function serveStaticFile(request) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  let filePath = resolve(publicRoot, `.${pathname}`);
  if (filePath !== publicRoot && !filePath.startsWith(`${publicRoot}${sep}`)) {
    return new Response("Not found", { status: 404 });
  }

  if (!extname(filePath)) {
    const routeFile = `${filePath}.html`;
    if (pathname.endsWith("/")) {
      const directoryIndex = resolve(filePath, "index.html");
      if (existsSync(directoryIndex)) filePath = directoryIndex;
      else if (existsSync(routeFile)) filePath = routeFile;
      else filePath = directoryIndex;
    } else {
      const directoryIndex = resolve(filePath, "index.html");
      if (existsSync(directoryIndex)) {
        return Response.redirect(new URL(`${pathname}/${new URL(request.url).search}`, request.url), 301);
      }
      if (existsSync(routeFile)) filePath = routeFile;
      else if (existsSync(filePath) && statSync(filePath).isDirectory()) filePath = directoryIndex;
    }
  }

  if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
  const headers = new Headers(responseHeaders);
  if (filePath.endsWith(".html")) headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  if (filePath.endsWith("/study/search-index.json")) headers.set("Cache-Control", "public, max-age=3600, must-revalidate");
  return new Response(Bun.file(filePath), { headers });
}

async function startDevelopment() {
  try {
    await runBuild(true);
  } catch (error) {
    console.error(`Initial build failed: ${error.message}`);
  }

  startWatching();
  studySnapshot = snapshotStudyFiles();
  studyPollTimer = setInterval(pollStudySources, studyPollIntervalMs);
  console.log("Watching website and study sources. Website page, style, and asset edits rebuild only the main site; study edits rebuild all generated pages.");

  const server = Bun.serve({ port: 8787, fetch: serveStaticFile });
  console.log(`Serving public/ at http://localhost:${server.port}`);
  let shuttingDown = false;
  const stop = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearTimeout(timer);
    clearInterval(studyPollTimer);
    for (const watcher of watchers) watcher.close();
    server.stop(true);
  };

  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
}

void startDevelopment();
