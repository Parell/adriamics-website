import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { STUDY_MANIFEST } from "./study/source/manifest.js";
import katex from "katex";

const root = dirname(fileURLToPath(import.meta.url));
const website = resolve(root, "website");
const roboticsApp = resolve(root, "..", "robotics-vision-shallot");
const output = resolve(root, "public");
const websiteCssVersion = createHash("sha256").update(readFileSync(resolve(website, "website.css"))).digest("hex").slice(0, 12);
const bundleBrowserScript = (entryPoint) => buildSync({
  entryPoints: [entryPoint],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "eof",
  write: false,
}).outputFiles[0].text;
const preserveStudyOutput = process.argv.includes("--preserve-study");

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

const projectRegistry = JSON.parse(readFileSync(resolve(website, "public.json"), "utf8"));
const projects = projectRegistry.projects;
if (!Array.isArray(projects) || projects.length === 0) throw new Error("website/public.json must define at least one public project.");
const projectIds = new Set();
const projectUrls = new Set();
for (const project of projects) {
  for (const key of ["id", "name", "label", "verb", "status", "headline", "url", "visual"]) {
    if (typeof project[key] !== "string" || !project[key].trim()) throw new Error(`Public project is missing ${key}.`);
  }
  if (!/^[a-z0-9-]+$/.test(project.id) || projectIds.has(project.id)) throw new Error(`Invalid or duplicate public project id: ${project.id}`);
  if (projectUrls.has(project.url)) throw new Error(`Duplicate public project URL: ${project.url}`);
  projectIds.add(project.id);
  projectUrls.add(project.url);
  if (!/^\/(?:[a-z0-9-]+\/)*$/.test(project.url) || project.url === "/") {
    throw new Error(`Invalid public project URL: ${project.url}`);
  }
  if (project.version !== undefined && (typeof project.version !== "string" || !project.version.trim())) {
    throw new Error(`Invalid public project version for ${project.id}.`);
  }
}

const studyManifest = STUDY_MANIFEST;
if (!Array.isArray(studyManifest?.structures) || studyManifest.structures.length === 0) {
  throw new Error("Study manifest must define at least one structure.");
}
function countTopics(nodes, location = "structures") {
  if (!Array.isArray(nodes)) throw new Error(`Study manifest ${location} must be an array.`);
  for (const [index, node] of nodes.entries()) {
    const nodeLocation = `${location}[${index}]`;
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      throw new Error(`Study manifest ${nodeLocation} must be an object.`);
    }
    if (typeof node.title !== "string" || !node.title.trim()) {
      throw new Error(`Study manifest ${nodeLocation} must have a title.`);
    }
    if (node.path !== undefined) {
      if (typeof node.path !== "string" || !node.path.trim()) {
        throw new Error(`Study manifest ${nodeLocation} has an invalid path.`);
      }
    }
    if (node.children !== undefined) countTopics(node.children, `${nodeLocation}.children`);
  }
}
countTopics(studyManifest.structures);

// Cloudflare checks out this repository alone, so the sibling app is not
// available there. Use the checked-in production snapshot for those builds;
// when the sibling source is present locally, rebuild the snapshot normally.
if (existsSync(resolve(roboticsApp, "package.json"))) {
  const bunExecutable = Bun.which("bun") ?? process.execPath;
  const staging = mkdtempSync(resolve(tmpdir(), "adriamics-robotics-"));
  try {
    const roboticsBuild = spawnSync(bunExecutable, ["run", "vite", "build", "--base=/hidden/robotic-arm/", `--outDir=${staging}`, "--emptyOutDir"], { cwd: roboticsApp, stdio: "inherit" });
    if (roboticsBuild.error) throw roboticsBuild.error;
    if (roboticsBuild.status !== 0) throw new Error(`Robotics Vision Lab build failed with exit code ${roboticsBuild.status}.`);
    const armOutput = resolve(website, "hidden", "robotic-arm");
    rmSync(armOutput, { recursive: true, force: true });
    cpSync(staging, armOutput, { recursive: true });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
} else if (!existsSync(resolve(website, "hidden", "robotic-arm", "index.html"))) {
  throw new Error("Robotics Vision Lab source and the checked-in website/hidden production snapshot are both missing.");
}

// Do not remove the last good site output until the controlled public inputs
// have passed validation. A malformed registry or Study manifest must not
// leave the deployment directory blank.
if (!preserveStudyOutput) {
  // Keep the last generated Study pages available while the Study builder
  // writes their replacements. This avoids a temporary /study/ 404 during
  // full builds in the local Wrangler server.
  mkdirSync(output, { recursive: true });
  for (const entry of readdirSync(output)) {
    if (entry === "study") continue;
    rmSync(resolve(output, entry), { recursive: true, force: true });
  }
}

function renderProjectNavigation(currentPath) {
  return `<header class="site-header"><div class="shell site-header__inner"><a class="site-brand" href="/" aria-label="adriamics home"><span>adri</span><em>amics</em></a><nav class="site-nav" aria-label="Main navigation"><button class="site-nav__contact" type="button" data-contact-open>Contact</button></nav></div></header>${renderContactPanel()}`;
}

function renderContactPanel() {
  return `<dialog class="contact-dialog" id="contact-dialog" aria-labelledby="contact-title"><div class="contact-dialog__inner"><div class="contact-dialog__heading"><div><h2 id="contact-title">Let's talk</h2><p><a href="mailto:contact@adriamics.com" data-copy-email="contact@adriamics.com">contact@adriamics.com</a></p></div><button class="contact-dialog__close" type="button" data-contact-close>Close</button></div><form class="contact-form" data-contact-form><div class="contact-form__grid"><label>Name<input name="name" autocomplete="name" required /></label><label>Email<input name="email" type="email" autocomplete="email" required /></label></div><label>Subject<input name="subject" required /></label><label>Message<textarea name="message" required></textarea></label><button class="project-action contact-form__submit" type="submit">Copy email template <span aria-hidden="true">↗</span></button><p class="contact-form__status" data-contact-status aria-live="polite"></p></form></div></dialog>`;
}

function renderFooter() {
  return `<footer class="shell site-footer"><span>adriamics © 2026</span><nav class="site-footer__social" aria-label="Social and contact links"><a href="https://x.com/adriamics" target="_blank" rel="noreferrer">X</a><a href="mailto:contact@adriamics.com" data-copy-email="contact@adriamics.com">contact@adriamics.com</a></nav><nav class="site-footer__legal" aria-label="Legal"><a href="/privacy-policy">Privacy</a><a href="/terms-of-service">Terms</a></nav></footer>`;
}

function renderGenericProjectPage(project) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><meta name="color-scheme" content="dark"/><meta name="description" content="${escapeHtml(project.headline)}"/><title>${escapeHtml(project.name)} — adriamics</title><link rel="stylesheet" href="/website.css"/><script defer src="/website.js"></script></head><body class="project-page"><!-- shared-site-header --><main id="content" class="shell project-detail"><p class="eyebrow">${escapeHtml(project.verb)}</p><h1>${escapeHtml(project.name)}</h1><p class="project-detail__lede">${escapeHtml(project.headline)}</p><dl class="project-status"><div><dt>Status</dt><dd>${escapeHtml(project.status)}</dd></div></dl></main><!-- shared-site-footer --></body></html>`;
}

function applyProjectFacts(html) {
  return html.replace(/\{\{project\.([a-z0-9-]+)\.([a-z]+)\}\}/g, (token, id, field) => {
    const project = projects.find((entry) => entry.id === id);
    if (!project) throw new Error(`Project page references unknown project: ${id}`);
    const value = field === "headline" || field === "status" || field === "version" || field === "name" || field === "label" || field === "verb" ? project[field] : undefined;
    if (value === undefined) throw new Error(`Project ${id} does not publish ${field}.`);
    return escapeHtml(value);
  });
}

mkdirSync(output, { recursive: true });

const files = ["website.css", "robots.txt", "_headers"];

for (const file of files) {
  const source = resolve(website, file);
  if (existsSync(source)) cpSync(source, resolve(output, file));
}
writeFileSync(resolve(output, "website.js"), bundleBrowserScript(resolve(website, "website.ts")));
for (const [file, route] of [["index.html", "/"], ["privacy-policy.html", "/privacy-policy"], ["terms-of-service.html", "/terms-of-service"]]) {
  let html = readFileSync(resolve(website, file), "utf8");
  html = applyProjectFacts(html);
  if (!html.includes('/website.js')) html = html.replace('</head>', '  <script defer src="/website.js"></script>\n</head>');
  for (const [marker, markup] of [["<!-- shared-site-header -->", renderProjectNavigation(route)], ["<!-- shared-site-footer -->", renderFooter()]]) {
    if (html.split(marker).length !== 2) throw new Error(`${file} must contain exactly one ${marker} marker.`);
    html = html.replace(marker, markup);
  }
  html = html.replace(/(\/website\.css\?v=)[a-zA-Z0-9._-]+/g, `$1${websiteCssVersion}`);
  html = html.replace(/href="\/website\.css(?:\?v=[^"]*)?"/g, `href="/website.css?v=${websiteCssVersion}"`);
  writeFileSync(resolve(output, file), html);
}
for (const [file, route] of [["frame/index.html", "/frame/"], ["frame/getting-started/index.html", "/frame/getting-started/"]]) {
  let html = readFileSync(resolve(website, file), "utf8");
  if (!html.includes('/website.js')) html = html.replace('</head>', '  <script defer src="/website.js"></script>\n</head>');
  for (const [marker, markup] of [["<!-- shared-site-header -->", renderProjectNavigation(route)], ["<!-- shared-site-footer -->", renderFooter()]]) {
    if (html.split(marker).length !== 2) throw new Error(`${file} must contain exactly one ${marker} marker.`);
    html = html.replace(marker, markup);
  }
  html = html.replace(/(\/website\.css)(?:\?v=[a-zA-Z0-9._-]+)?/g, `$1?v=${websiteCssVersion}`);
  const destination = resolve(output, file);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, html);
}

for (const directory of ["assets", "privacy-policy", "terms-of-service", "rocinante"]) {
  const source = resolve(website, directory);
  if (existsSync(source)) cpSync(source, resolve(output, directory), { recursive: true });
}

const hiddenOutput = resolve(output, "hidden");
rmSync(hiddenOutput, { recursive: true, force: true });
cpSync(resolve(website, "hidden"), hiddenOutput, {
  recursive: true,
  filter: (sourcePath) => !sourcePath.endsWith(".ts") && !sourcePath.endsWith(".py"),
});
const diffusionOutput = resolve(hiddenOutput, "diffusion");
mkdirSync(diffusionOutput, { recursive: true });
const diffusionHtmlPath = resolve(diffusionOutput, "index.html");
let diffusionHtml = readFileSync(diffusionHtmlPath, "utf8");
diffusionHtml = diffusionHtml.replace(/(<script id="lesson-equations" type="application\/json">)([\s\S]*?)(<\/script>)/, (_match, open, raw) => {
  const source = JSON.parse(raw).source;
  const rendered = source.map((equation) => katex.renderToString(equation, { displayMode: true, throwOnError: true, output: "html" }));
  return `${open}${JSON.stringify({ rendered })}${_match.slice(_match.length - 9)}`;
});
if (!diffusionHtml.includes('"rendered"')) throw new Error("Could not render diffusion lesson equations with KaTeX.");
writeFileSync(diffusionHtmlPath, diffusionHtml);
writeFileSync(resolve(diffusionOutput, "diffusion.js"), bundleBrowserScript(resolve(website, "hidden", "diffusion", "diffusion.ts")));
const fourierOutput = resolve(hiddenOutput, "fourier-pde");
const fourierHtmlPath = resolve(fourierOutput, "index.html");
let fourierHtml = readFileSync(fourierHtmlPath, "utf8");
const equationSource = fourierHtml.match(/<script id="presentation-equations" type="application\/json">([\s\S]*?)<\/script>/);
if (!equationSource) throw new Error("Fourier slideshow is missing its equation source.");
const equations = JSON.parse(equationSource[1]).source;
if (!Array.isArray(equations) || equations.some((equation) => typeof equation !== "string")) {
  throw new Error("Fourier slideshow equation source must be an array of TeX strings.");
}
const usedEquations = new Set();
fourierHtml = fourierHtml.replace(/<(div|span)([^>]*?)\sdata-equation="(\d+)"([^>]*)><\/\1>/g, (_match, tag, before, rawIndex, after) => {
  const index = Number(rawIndex);
  if (equations[index] === undefined) throw new Error(`Fourier slideshow references missing equation ${index}.`);
  usedEquations.add(index);
  const rendered = katex.renderToString(equations[index], { displayMode: tag === "div", throwOnError: true, output: "html" });
  return `<${tag}${before}${after}>${rendered}</${tag}>`;
});
if (usedEquations.size !== equations.length || /data-equation="\d+"/.test(fourierHtml)) {
  throw new Error("Fourier slideshow equation placeholders do not match their TeX source.");
}
fourierHtml = fourierHtml.replace(equationSource[0], "");
writeFileSync(fourierHtmlPath, fourierHtml);
writeFileSync(resolve(fourierOutput, "presentation.js"), bundleBrowserScript(resolve(website, "hidden", "fourier-pde", "presentation.ts")));

mkdirSync(resolve(output, "assets"), { recursive: true });
for (const asset of ["favicon.png", "image-1.webp", "image-2.webp", "image-3.webp"]) {
  const source = resolve(root, "assets", asset);
  cpSync(source, resolve(output, "assets", asset));
}
cpSync(resolve(root, "LICENSE"), resolve(output, "LICENSE"));

const studyOutput = resolve(output, "study");
mkdirSync(studyOutput, { recursive: true });
for (const file of ["study.css"]) {
  cpSync(resolve(root, "study", file), resolve(studyOutput, file));
}
for (const directory of ["assets", "webmeji"]) {
  const source = resolve(root, "study", directory);
  const destination = resolve(studyOutput, directory);
  if (existsSync(source)) {
    if (directory === "webmeji") rmSync(destination, { recursive: true, force: true });
    cpSync(source, destination, {
      recursive: true,
      filter: (sourcePath) => !sourcePath.endsWith(".ts"),
    });
  }
}
const katexOutput = resolve(studyOutput, "katex");
mkdirSync(katexOutput, { recursive: true });
cpSync(resolve(root, "node_modules", "katex", "dist", "katex.min.css"), resolve(katexOutput, "katex.min.css"));
cpSync(resolve(root, "node_modules", "katex", "dist", "fonts"), resolve(katexOutput, "fonts"), { recursive: true });
writeFileSync(resolve(studyOutput, "study.js"), bundleBrowserScript(resolve(root, "study", "study.ts")));
writeFileSync(resolve(studyOutput, "webmeji", "config.js"), bundleBrowserScript(resolve(root, "study", "webmeji", "config.ts")));
writeFileSync(resolve(studyOutput, "webmeji", "webmeji.js"), bundleBrowserScript(resolve(root, "study", "webmeji", "webmeji.ts")));

console.log(`Built Cloudflare deployment files in ${output}`);
