/* gaps-1129 crawler. bun crawl.js <siteDir> <port> <outDir> <profile> <width> <urlSuffix> <view,view,...>
   Serves siteDir, ESPN/Sleeper/other API calls go through curl with a desktop UA (read only), speech stubbed.
   Per view: clicks [data-v=view], waits, saves visible text and a screenshot, lists page errors and failed fetches. */
const path = require("path"), fs = require("fs"), cp = require("child_process");
const [siteDir, port, OUT, prof, W, suffix, views] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true }); process.env.PW_PROFILE = prof;
const { chromium } = require("../game-clock/pw-shim.js");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const srv = Bun.serve({ port: +port, fetch(req) { let p = new URL(req.url).pathname; if (p.endsWith("/")) p += "index.html"; return new Response(Bun.file(siteDir + p)); } });
const stub = `(() => { const ss = { speak() {}, cancel() {}, pause() {}, resume() {}, getVoices: () => [], speaking: false, pending: false, addEventListener() {}, removeEventListener() {} };
 try { Object.defineProperty(window, "speechSynthesis", { value: ss, configurable: true }); } catch (e) {} HTMLMediaElement.prototype.play = function () { return Promise.resolve(); }; })();`;
const cache = {}, fails = [];
(async () => {
  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: +W, height: 1000 }, hasTouch: +W < 500, userAgent: UA })).newPage();
  const errs = []; page.on("pageerror", e => errs.push(e.message)); page.on("console", m => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 200)); });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: stub });
  await page.route("**/*", r => {
    const u = r.request().url();
    if (u.startsWith("http://localhost:" + port + "/")) return r.continue();
    if (/\.(png|jpg|jpeg|svg|gif|webp|woff2?|ttf|css)(\?|$)/.test(u)) return r.abort();
    if (/^https?:\/\//.test(u) && !/fonts\.g/.test(u)) {
      try {
        if (!cache[u]) { const t = cp.execFileSync("curl", ["-s", "-L", "-A", UA, "-w", "\n%{http_code}", "--max-time", "30", u], { maxBuffer: 1 << 28 }).toString(); const i = t.lastIndexOf("\n"); cache[u] = { body: t.slice(0, i), code: +t.slice(i + 1) }; }
        const c = cache[u]; if (c.code >= 400 || !c.code) fails.push(c.code + " " + u.slice(0, 160));
        return r.fulfill({ status: c.code || 502, body: c.body, contentType: "application/json", headers: { "access-control-allow-origin": "*" } });
      } catch (e) { fails.push("ERR " + u.slice(0, 160)); }
    }
    return r.abort();
  });
  await page.goto(`http://localhost:${port}/${suffix}`);
  await page.waitForTimeout(6000);
  for (const v of views.split(",")) {
    if (v !== "-") { try { await page.evaluate(v => { const el = document.querySelector(`[data-v="${v}"]`); if (el) el.click(); }, v); } catch (e) {} }
    await page.waitForTimeout(5000);
    const txt = await page.evaluate(() => ([...document.querySelectorAll("main")].find(m => m.offsetParent) || document.body).innerText.replace(/\n{3,}/g, "\n\n"));
    fs.writeFileSync(path.join(OUT, `${v}-${W}.txt`), txt);
    await page.screenshot({ path: path.join(OUT, `${v}-${W}.png`), fullPage: false });
    console.log(`== ${v} ${W}: ${txt.length} chars`);
  }
  if (process.env.DBG) console.log("DBG", JSON.stringify(await page.evaluate(process.env.DBG)).slice(0, 1500));
  console.log("ERRORS", JSON.stringify(errs.slice(0, 20))); console.log("FAILS", JSON.stringify([...new Set(fails)].slice(0, 30), null, 0));
  await b.close(); srv.stop(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
