// Zips the CONTENTS of dist/ (index.html at the zip root, forward-slash paths) and checks the limits.
import fs from "node:fs";
import archiver from "archiver";

const out = "pocket-racer-weblens.zip";
const output = fs.createWriteStream(out);
const zip = archiver("zip", { zlib: { level: 9 } });
zip.pipe(output);
zip.directory("dist/", false);
await zip.finalize();
await new Promise((r) => output.on("close", r));

const size = fs.statSync(out).size;
const html = fs.statSync("dist/index.html").size;
const abs = /(src|href)="\//.test(fs.readFileSync("dist/index.html", "utf8"));
console.log(`${out}: ${(size / 1024).toFixed(1)} KB (limit 8 MB) | index.html ${(html / 1024).toFixed(1)} KB (limit 1 MB)`);
if (size > 8 * 1024 * 1024 || html > 1024 * 1024 || abs) {
  console.error(abs ? "FAIL: absolute path in index.html" : "FAIL: size limit exceeded");
  process.exit(1);
}
