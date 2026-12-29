import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentDatabase } from "../src/db.mjs";
import { enrichTextWithLinks, extractSupportedUrls } from "../src/link-enricher.mjs";
import { WatcherEngine } from "../src/watcher.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "personal-agent-skills-"));
}

test("extractSupportedUrls picks supported social/platform links and ignores private/unsupported URLs", () => {
  const urls = extractSupportedUrls(
    "看看这个视频 https://www.bilibili.com/video/BV1xx411c7mD，还有 https://github.com/openai/openai-node) 以及内网 http://127.0.0.1:47321/review 和普通网页 https://example.com/a",
  );
  assert.deepEqual(urls, [
    "https://www.bilibili.com/video/BV1xx411c7mD",
    "https://github.com/openai/openai-node",
  ]);
});

test("enrichTextWithLinks appends read-only excerpt for supported URLs and skips gracefully on failure", async () => {
  const res = await enrichTextWithLinks("帮我整理成学习待办：https://www.bilibili.com/video/BV1xx411c7mD", {
    enabled: true,
    readerFn: async (url) => ({
      ok: true,
      url,
      channel: "bilibili",
      title: "高效时间管理实战课",
      author: "效率研究院",
      text: "本课讲解日程拆解三步法与专注块防守要点。",
    }),
  });
  assert.equal(res.enriched.length, 1);
  assert.match(res.text, /【链接正文只读预取】/);
  assert.match(res.text, /高效时间管理实战课/);
  assert.match(res.text, /日程拆解三步法/);

  const failRes = await enrichTextWithLinks("看看 https://www.xiaohongshu.com/explore/123", {
    enabled: true,
    readerFn: async () => ({ ok: false, errorCode: "NEED_LOGIN", noRetry: true }),
  });
  assert.equal(failRes.enriched.length, 0);
  assert.equal(failRes.text, "看看 https://www.xiaohongshu.com/explore/123");
});

test("WatcherEngine supports scrapling_get / scrapling_fetch with CSS selector and still enforces DNS SSRF check", async () => {
  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);
  const calls = [];
  let htmlSnippet = "<span>暂未开放</span>";

  const engine = new WatcherEngine({
    getConfig: () => ({
      proactive: { desktopNotifications: false },
      tools: { scraplingPath: "/fake/scrapling" },
    }),
    db,
    dnsLookupFn: async (host) => {
      if (host === "evil-rebind.example") return [{ address: "127.0.0.1", family: 4 }];
      return [{ address: "93.184.216.34", family: 4 }];
    },
    scraplingFn: async (url, opts) => {
      calls.push({ url, opts });
      return htmlSnippet;
    },
    onLog: () => {},
  });

  // Invalid engine rejected
  assert.throws(() =>
    engine.createWatcher({
      name: "非法引擎",
      kind: "url_change",
      url: "https://example.com/a",
      config: { engine: "curl_evil" },
    }),
  );

  // Valid scrapling_fetch watcher with CSS selector
  const w = engine.createWatcher({
    name: "JS 渲染报名页",
    kind: "url_keyword",
    url: "https://example.com/register",
    config: {
      engine: "scrapling_fetch",
      css_selector: "#status-banner",
      keyword: "报名开始",
      mode: "appear",
    },
  });

  const c1 = await engine.checkWatcher(w.id);
  assert.equal(c1.evalRes.triggered, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.mode, "fetch");
  assert.equal(calls[0].opts.cssSelector, "#status-banner");

  htmlSnippet = "<span>2027 报名开始！</span>";
  const c2 = await engine.checkWatcher(w.id);
  assert.equal(c2.evalRes.triggered, true);

  // DNS SSRF check MUST still block before scraplingFn is ever invoked
  const wSsrf = engine.createWatcher({
    name: "重绑定拦截",
    kind: "url_change",
    url: "https://evil-rebind.example/secret",
    config: { engine: "scrapling_get" },
  });
  const cSsrf = await engine.checkWatcher(wSsrf.id);
  assert.match(cSsrf.error, /内网或本机/);
  assert.equal(calls.length, 2); // scraplingFn was NOT called for SSRF target!

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
