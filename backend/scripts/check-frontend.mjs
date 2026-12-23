import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(here, "../../index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(source => source.trim().length > 0);

if (!scripts.length) throw new Error("index.html içinde çalıştırılabilir script bulunamadı.");
scripts.forEach((source, index) => {
  new vm.Script(source, { filename: "index.html:inline-script-" + (index + 1) + ".js" });
});
console.log("Frontend inline JavaScript syntax OK (" + scripts.length + " script).");
