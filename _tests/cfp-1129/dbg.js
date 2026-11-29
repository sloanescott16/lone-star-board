/* v121 check of the CFP committee Top 25 card on the Rankings page. bun _tests/cfp-1129/check.js <shots dir> <profile dir>
   Serves this worktree on 8792. ESPN feeds go through curl (live, read only), nothing else leaves the PC, speech and audio stubbed.
   Prints the rendered CFP rows and the same rows read straight from the feed, at 1280 and 390 wide, and saves screenshots. */
const path = require("path"), fs = require("fs"), cp = require("child_process");
const SHOTS = process.argv[2] || path.join(__dirname, "shots"); fs.mkdirSync(SHOTS, { recursive: true });
process.env.PW_PROFILE = process.argv[3] || path.join(__dirname, "profile");
const { chromium } = require("../game-clock/pw-shim.js");
const root = path.join(__dirname, "../..");
const srv = Bun.serve({ port: 8792, fetch(req) { let p = new URL(req.url).pathname; if (p.endsWith("/")) p += "index.html"; return new Response(Bun.file(root + p)); } });
const cache = {};
const stub = `(() => {
  const ss = { speak() {}, cancel() {}, pause() {}, resume() {}, getVoices: () => [], speaking: false, pending: false, addEventListener() {}, removeEventListener() {} };
  try { Object.defineProperty(window, "speechSynthesis", { value: ss, configurable: true }); } catch (e) {}
  HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
})();`;
const feed = JSON.parse(cp.execFileSync("curl", ["-s", "--max-time", "20", "https://site.api.espn.com/apis/site/v2/sports/football/college-football/rankings"]).toString());
const cfp = feed.rankings.find(r => r.type === "cfp");
const want = cfp.ranks.map(r => `${r.current} ${r.team.shortDisplayName || r.team.location} ${r.recordSummary}`);
(async () => {
  const b = await chromium.launch(), out = [];
  for (const [nm, w, h] of [["desktop", 1280, 1000], ["phone", 390, 844]]) {
    const page = await (await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 500 })).newPage();
    const errs = []; page.on("pageerror", e => errs.push(e.message));
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: stub });
    await page.route("**/*", r => {
      const u = r.request().url();
      console.log("req", u.slice(0,110)); if (u.startsWith("http://localhost:8792/")) return r.continue();
      if (/espn\.com\/|sleeper\.(app|com)\//.test(u) && !/\.(png|jpg|svg)/.test(u)) {
        try { cache[u] = cache[u] || cp.execFileSync("curl", ["-s", "--max-time", "20", u]).toString(); return r.fulfill({ body: cache[u], contentType: "application/json" }); } catch (e) {}
      }
      return r.abort();
    });
    page.on("console", m => console.log("console", String(m.text ? m.text() : m).slice(0,150))); await page.goto("http://localhost:8792/?lg=cfb#ranks");
    try { await page.waitForFunction(() => document.querySelector("#cfpAsOf") && document.querySelectorAll("#rkPoll table.rs").length >= 2, undefined, { timeout: 8000 }); } catch (e) { errs.push("timeout waiting for CFP card"); }
    await page.waitForTimeout(800);
    const got = await page.evaluate(() => {
      const t = document.querySelector("#cfpAsOf")?.closest(".gcard"); if (!t) return null;
      return { asOf: document.querySelector("#cfpAsOf").textContent, title: t.querySelector("h3").textContent, note: t.querySelector(".gn")?.textContent,
        rows: [...t.querySelectorAll("tbody tr")].map(tr => { const td = tr.querySelectorAll("td"); return td[0].querySelector(".rkn").textContent + " " + td[0].querySelector("b").textContent + " " + td[1].textContent; }),
        mv: [...t.querySelectorAll("tbody tr")].slice(0, 4).map(tr => tr.querySelectorAll("td")[2].textContent) };
    });
    await page.screenshot({ path: path.join(SHOTS, `cfp-${nm}.png`) });
    out.push({ viewport: nm, same: JSON.stringify(got?.rows) === JSON.stringify(want), got, errors: errs });
    await page.close();
  }
  await b.close(); srv.stop();
  console.log(JSON.stringify({ want, out }, null, 1));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
