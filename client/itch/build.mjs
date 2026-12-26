// Builds the whole client into one HTML file for itch.io: out/itch/index.html.
//
//   node itch/build.mjs [client folder to build, default: this one]
//
// GAME_SERVER_URL picks the game server (default: the live one). That server must
// list itch's address in server/src/cors-origins.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ownClient = path.dirname(here);
const client = path.resolve(process.argv[2] ?? ownClient);
const outDir = path.join(ownClient, "out/itch");
const server = process.env.GAME_SERVER_URL ?? "https://vynix-server.duckdns.org";
const require = createRequire(path.join(ownClient, "package.json"));

// esbuild isn't a dependency of the client: npx fetches this version once.
const esbuildPath = execFileSync(
  "npx", ["--yes", "--package=esbuild@0.25.12", "-c", "command -v esbuild"], { encoding: "utf8" },
).trim();
const esbuild = require(path.join(path.dirname(esbuildPath), "../esbuild/lib/main.js"));

const MIME = { ".mp3": "audio/mpeg", ".png": "image/png", ".webp": "image/webp", ".json": "application/json", ".woff2": "font/woff2" };
const dataUri = (file) => `data:${MIME[path.extname(file)]};base64,${readFileSync(file).toString("base64")}`;

// Every file the code asks the site for, embedded once and looked up by address.
const assets = {};
function embed(url) {
  const key = url.slice(1);
  assets[key] ??= dataUri(path.join(client, "public", url === "/api/data" ? "POS.json" : url));
  return `globalThis.__ASSETS[${JSON.stringify(key)}]`;
}

const itch = {
  name: "itch",
  setup(build) {
    const nav = path.join(here, "navigation.tsx");
    build.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: nav }));
    build.onResolve({ filter: /^next\/(link|dynamic)$/ }, (a) => ({ path: a.path, namespace: "next" }));
    build.onLoad({ filter: /.*/, namespace: "next" }, (a) => ({
      contents: `export { ${a.path === "next/link" ? "Link" : "dynamic"} as default } from ${JSON.stringify(nav)};`,
      resolveDir: here,
    }));
    build.onResolve({ filter: /^next(\/|$)/ }, (a) => ({ errors: [{ text: `${a.path} has no stand-in in itch/navigation.tsx` }] }));
    // Next supplies this Node module to browsers; use the same copy.
    build.onResolve({ filter: /^events$/ }, () => ({ path: require.resolve("next/dist/compiled/events/events.js") }));
    build.onResolve({ filter: /^@\// }, (a) =>
      build.resolve(`./${a.path.slice(2)}`, { resolveDir: client, kind: a.kind }));
    // Our own sources only, never node_modules.
    build.onLoad({ filter: /\.tsx?$/ }, (a) => {
      if (a.path.includes("node_modules")) return;
      const contents = readFileSync(a.path, "utf8")
        .replace(/(["'])url\('(\/[^']+)'\)\1/g, (_, q, url) => `("url(" + ${embed(url)} + ")")`)
        .replace(/(["'])(\/(?:sounds|images)\/[^"']+|\/api\/data)\1/g, (_, q, url) => embed(url));
      const missed = contents.match(/["'`(]\/(?:sounds|images|api)\/[^"'`)]*/);
      if (missed) return { errors: [{ text: `Address not embedded: ${missed[0]}`, location: { file: a.path } }] };
      return { contents, loader: a.path.endsWith("x") ? "tsx" : "ts", resolveDir: path.dirname(a.path) };
    });
  },
};

const { outputFiles } = await esbuild.build({
  entryPoints: [path.join(here, "main.tsx")],
  bundle: true, write: false, minify: true, format: "iife", target: "es2022", platform: "browser",
  jsx: "automatic", charset: "utf8", legalComments: "none", logLevel: "warning",
  nodePaths: [path.join(ownClient, "node_modules")],
  define: {
    __dirname: '"/"', // read, but never used, by Next's copy of events
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_SOCKET_URL": JSON.stringify(server),
    // No analytics on itch.
    "process.env.NEXT_PUBLIC_POSTHOG_KEY": '""',
  },
  logOverride: { "ignored-directive": "silent", "module-level-directive": "silent" },
  plugins: [itch],
});
const js = outputFiles[0].text;

// The same Tailwind pass as the site, plus what app/layout.tsx does with next/font.
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");
const cssFile = path.join(client, "app/globals.css");
const css = (await postcss([tailwind({ base: client, optimize: true })])
  .process(readFileSync(cssFile, "utf8"), { from: cssFile })).css;
const fonts = [["Geist", "--font-geist-sans"], ["InterTight", "--font-display"], ["GeistMono", "--font-geist-mono"], ["ChangaOne", "--font-game"]];
const fontCss = fonts.map(([name]) =>
  `@font-face{font-family:${name};font-weight:100 900;font-display:swap;src:url(${dataUri(path.join(client, `app/fonts/${name}.woff2`))}) format("woff2")}`).join("")
  + `body{${fonts.map(([name, variable]) => `${variable}:${name},Arial,sans-serif`).join(";")}}`;

// Browsers that block storage for framed sites throw on any use of it: keep the
// settings in memory for the visit instead.
const storage = `for(const k of["localStorage","sessionStorage"]){try{window[k].getItem("x")}catch{const m=new Map;Object.defineProperty(window,k,{value:{getItem:n=>m.has(n)?m.get(n):null,setItem:(n,v)=>{m.set(n,String(v))},removeItem:n=>{m.delete(n)},clear:()=>m.clear()}})}}`;

if (/<\/script|<!--/i.test(js)) throw new Error("The code contains text that would end its script tag early");
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Zentra.io</title>
<style>${fontCss}${css}</style>
</head>
<body class="antialiased">
<div id="root"></div>
<script>${storage}globalThis.__ASSETS=${JSON.stringify(assets)}</script>
<script>${js}</script>
</body>
</html>
`;
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "index.html");
writeFileSync(out, html);
console.log(`${out}\n${(html.length / 1e6).toFixed(1)} MB, ${Object.keys(assets).length} embedded files, server ${server}`);
