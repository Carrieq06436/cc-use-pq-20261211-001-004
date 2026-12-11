import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { createApp } from "../casework/server.js";
import { session } from "./browser-profile.js";
import { build } from "../lab/build.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
async function start() {
  await build(resolve("dist"));
  const server = createApp(resolve("dist", "split"), ":memory:", { seed: true });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
async function api(page, path, options) {
  return page.evaluate(
    async ([path, options]) => {
      const response = await fetch("/api/" + path, options);
      return { status: response.status, data: await response.json() };
    },
    [path, options],
  );
}
async function postApi(page, path, payload, key) {
  return api(page, path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Operation-Id": key },
    body: JSON.stringify(payload),
  });
}
const bodyMarker = "VCHECK-MOBILE-01";

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const { server, url } = await start();
const clients = [];
try {
  const mobile = await session(browser, true);
  const county = await session(browser, false);
  const desk = await session(browser, false);
  clients.push(mobile, county, desk);

  /* 1. 移动 Chromium：只有转述的 C0002——摘要先给可确认范围，正文选择事实后才到达 */
  await mobile.step("移动核对转述案卷摘要与争议事实两段（C0002）", async (page) => {
    const materialRequests = [];
    page.on("request", (req) => {
      const parsed = new URL(req.url());
      if (parsed.pathname === "/api/dispute-materials" || parsed.pathname === "/api/evidence-body")
        materialRequests.push(parsed.pathname + parsed.search);
    });
    await page.goto(url + "/case?id=C0002");
    await page.getByRole("heading", { name: "C0002 · 待核线索", exact: true }).waitFor();

    const order = await page.evaluate(() =>
      [...document.querySelectorAll("main > section, main section")]
        .map((node) => node.getAttribute("data-section") || node.querySelector("h2")?.textContent?.trim() || "")
        .slice(0, 6),
    );
    assert.ok(order.indexOf("confirmable-scope") >= 0);
    assert.ok(order.indexOf("confirmable-scope") < order.indexOf("disputes"), "可确认范围必须先于争议展开段呈现");

    const scope = page.locator('[data-section="confirmable-scope"]');
    await scope.waitFor();
    const scopeText = await scope.innerText();
    assert.match(scopeText, /目前可确认的范围/);
    assert.match(scopeText, /唯一原记录谱系/);
    assert.match(scopeText, /摘写/);
    assert.match(scopeText, /不能确认|需补入独立核对/);
    assert.equal((await api(page, "case?id=C0002")).data.disputeBrief.blocked, true);
    assert.equal(JSON.stringify(await api(page, "case?id=C0002")).includes("此为唯一原始目击登记"), false);
    assert.equal(JSON.stringify(await api(page, "disputes?id=C0002")).includes("此为唯一原始目击登记"), false);
    assert.equal(await page.getByText("此为唯一原始目击登记").count(), 0);

    await button(page, "展开争议事实（2 项）").click();
    await page.locator('[data-section="disputes"] [data-fact-id="scene-time"]').waitFor();
    await page.getByRole("table", { name: "原记录谱系：换写摘写不是第二来源" }).waitFor();
    assert.equal(materialRequests.length, 0, "选择事实前不得请求材料正文");

    const responsePromise = page.waitForResponse(
      (response) => response.url().includes("/api/dispute-materials?") && response.url().includes("fact=scene-time"),
    );
    await page.locator('[data-section="disputes"] [data-fact-id="scene-time"]').click();
    const response = await responsePromise;
    assert.equal(response.status(), 200);
    await page.getByText("此为唯一原始目击登记").waitFor();
    assert.ok(materialRequests.some((row) => row.includes("/api/dispute-materials")));

    const timeline = page.getByRole("table", { name: "材料与办理先后" });
    await timeline.waitFor();
    const titles = await timeline.locator("tbody tr td:nth-child(3)").allInnerTexts();
    assert.deepEqual(titles, [
      "材料形成 · 石门坳南段目击原记录",
      "材料形成 · 石门坳目击摘要（摘写一）",
      "材料形成 · 石门坳目击摘要（摘写二）",
    ]);
  }, true);

  /* 2. 移动 Chromium：冲突中的 C0001——摘要同时给出两个时点与支持来源 */
  await mobile.step("移动核对冲突案卷摘要并按事实读取原据（C0001 办理前）", async (page) => {
    await page.goto(url + "/case?id=C0001");
    await page.getByRole("heading", { name: "C0001 · 待核线索", exact: true }).waitFor();
    const scopeText = await page.locator('[data-section="confirmable-scope"]').innerText();
    assert.match(scopeText, /08:10/);
    assert.match(scopeText, /08:40/);
    assert.match(scopeText, /矛盾取值/);
    assert.equal(await page.locator('[data-scope-blocked="true"]').count(), 1);
    await button(page, "展开争议事实（2 项）").click();
    await page.locator('[data-section="disputes"] [data-fact-id="scene-time"]').waitFor();
    const responsePromise = page.waitForResponse((r) => r.url().includes("/api/dispute-materials") && r.url().includes("fact=scene-time"));
    await page.locator('[data-section="disputes"] [data-fact-id="scene-time"]').click();
    await responsePromise;
    await page.getByText(/接警与到场交接时间/).first().waitFor();
    assert.ok(await page.getByText(/接警与到场交接时间/).count() >= 1);
  }, true);

  /* 3. 桌面属地执法：UI 补入独立观察，逐项给出采信/不采信依据并认定 */
  await county.step("属地执法补入独立核对材料并逐项认定争议", async (page) => {
    await page.goto(url + "/county");
    await page.getByRole("heading", { name: "属地执法", exact: true }).waitFor();
    await button(page, "办理 C0001").click();
    const console = page.locator('[data-dispute-console="C0001"]');
    await console.locator('[data-fact-id="scene-time"]').waitFor();

    await page.getByLabel("材料名称").fill("雾松岭北线独立复核记录");
    await page.getByLabel(/材料正文/).fill(
      "【移动验收独立核对 " + bodyMarker + "｜合成】核查员比对巡护轨迹与现场照片时间戳，确认塌痕形成于08:10前后；救援交接单08:40记载的是接警与到场交接时间。",
    );
    await page.getByLabel("对应争议事实").selectOption("scene-time");
    await page.getByLabel("主张现场时点（分钟）").fill("490");
    await page.getByLabel("同一观察簇键").fill("OBS-MA-NORTH-20261211");
    await page.getByLabel("新来源谱系键（不得沿用原记录谱系）").fill("LINE-VERIFY-MOBILE-01");
    await button(page, "补入独立核对材料").click();
    await page.getByText("已确认 · 第 9 版").waitFor();

    await console.locator('[data-fact-id="scene-time"]').click();
    await console.locator('[data-claim-decision="E0009"]').waitFor();
    await console.locator('[data-claim-decision="E0001"]').selectOption("support");
    await console.locator('[data-claim-decision="E0002"]').selectOption("support");
    await console.locator('[data-claim-decision="E0003"]').selectOption("support");
    await console.locator('[data-claim-decision="E0004"]').selectOption("support");
    await console.locator('[data-claim-decision="E0005"]').selectOption("reject");
    await console.locator('[data-claim-decision="E0009"]').selectOption("support");
    await page.getByLabel("支持与不采信的依据").fill(
      "08:10 由目击原记录谱系、巡护记录与新补独立复核三个相互独立的来源支持；E0005 救援交接单的08:40是接警交接时点，正文自述交接时塌痕已存在，不能作为现场发现时点，故不采信。",
    );
    await page.getByLabel("认定结论", { exact: true }).selectOption("confirmed");
    await button(page, "记录争议认定").click();
    await page.getByText("已确认 · 第 10 版").waitFor();

    await button(page, "刷新联办案卷").click();
    await page.locator('[data-revision="10"]').waitFor();
    await button(page, "办理 C0001").click();
    await page.getByLabel("结论说明").fill("移动验收：争议已逐项认定，08:10 三源印证，08:40 交接时点不采信，雾松岭北线风险属实。");
    const boxes = page.locator('input[name="evidenceIds"]');
    assert.equal(await boxes.count(), 6);
    for (const box of await boxes.all()) await box.check();
    await button(page, "确认调查").click();
    await page.getByText("已确认 · 第 11 版").waitFor();

    await button(page, "办理 C0001").click();
    await page.getByLabel("行政处理金额").fill("1200");
    await button(page, "核定行政处理").click();
    await page.getByText("已确认 · 第 12 版").waitFor();
  });

  /* 4. 救援岗位独立核定费用——争议解除后责任资格开放 */
  await desk.step("救援岗位核定 C0001 费用", async (page) => {
    await page.goto(url + "/rescue");
    await page.getByRole("heading", { name: "救援核算", exact: true }).waitFor();
    await button(page, "核算 C0001").click();
    await page.getByLabel("合成救援行动编号").fill("RES-MOBILE-MA-01");
    await page.getByLabel("救援时长（分钟）").fill("130");
    await page.getByLabel("核定费用").fill("8600");
    await button(page, "确认救援核算").click();
    await page.getByText("已确认 · 第 13 版").waitFor();
  });

  /* 5. 监督岗对转述案卷提出事实复核，页面可看先后 */
  await desk.step("监督岗提出 C0002 现场事实复核", async (page) => {
    await page.goto(url + "/oversight");
    await page.getByRole("heading", { name: "公益监督", exact: true }).waitFor();
    await page.getByRole("heading", { name: "现场事实复核", exact: true }).waitFor();
    const host = page.locator('[data-fact-review-host="C0002"]');
    await host.locator('select[name="factId"]').waitFor();
    await host.getByLabel("复核意见").fill("请按原记录、两份摘写与登记时点的先后，复核08:20是否只有一个独立来源。");
    await host.getByRole("button", { name: "提出事实复核", exact: true }).click();
    await page.getByText("已确认 · 第 14 版").waitFor();
  });

  /* 6. 对照案卷 C0002 办理部分认定与待补证结论；行政/核算仍不得确认 */
  const current = await api(desk.page, "cases");
  const rev = current.data.revision;
  const c2d = await api(desk.page, "disputes?id=C0002");
  const c2time = c2d.data.facts.find((f) => f.id === "scene-time");
  const partial = await postApi(
    desk.page,
    "action",
    {
      action: "ruleDispute", actor: "county", id: "C0002", revision: rev, minute: 506, factId: "scene-time", conclusion: "partial",
      summary: "仅同一份目击原记录谱系支持08:20，两份摘写是换写副本；先记录转述片段，独立核对补齐前整件不能确认。",
      decisions: c2time.claims.map((c) => ({ evidenceId: c.evidenceId, decision: "support" })),
    },
    "acceptance-disp-c2-rule-0001",
  );
  assert.equal(partial.status, 201, JSON.stringify(partial.data));
  const inconclusive = await postApi(
    desk.page,
    "action",
    {
      action: "assess", actor: "county", id: "C0002", revision: partial.data.revision, minute: 506, outcome: "inconclusive",
      summary: "只有转述材料，独立观察不足，登记部分范围后待补证。", evidenceIds: ["E0006", "E0007", "E0008"],
    },
    "acceptance-disp-c2-assess-0001",
  );
  assert.equal(inconclusive.status, 201, JSON.stringify(inconclusive.data));
  const blockedFine = await postApi(
    desk.page,
    "action",
    {
      action: "fine", actor: "county", id: "C0002", revision: inconclusive.data.revision, minute: 506, amount: 500, reference: "SHOULD-NOT",
    },
    "acceptance-disp-c2-fine-0001",
  );
  assert.equal(blockedFine.status, 409);
  assert.equal(blockedFine.data.code, "stage");

  /* 7. 移动 Chromium 复核补证后的 C0001：摘要转为已确认范围 */
  await mobile.step("移动复核补证认定后的 C0001 摘要", async (page) => {
    await page.goto(url + "/case?id=C0001");
    await page.getByRole("heading", { name: "C0001 · 双项责任待核", exact: true }).waitFor();
    const scopeText = await page.locator('[data-section="confirmable-scope"]').innerText();
    assert.match(scopeText, /已按认定确认/);
    assert.match(scopeText, /08:10/);
    assert.equal(await page.locator('[data-scope-blocked="false"]').count(), 1);
    await button(page, "展开争议事实（2 项）").click();
    await page.locator('[data-section="disputes"] [data-fact-id="scene-time"]').click();
    await page.getByText(bodyMarker).waitFor();
    await page.getByText(/对 E0005 不予采信|E0005.*不采信/).first().waitFor();
  }, true);

  /* 8. 两案卷对照：观察摘要、调查确认、后续责任资格 */
  const [c1Case, c2Case, c1Disp, c2Disp, reconciliation] = await Promise.all([
    api(desk.page, "case?id=C0001"),
    api(desk.page, "case?id=C0002"),
    api(desk.page, "disputes?id=C0001"),
    api(desk.page, "disputes?id=C0002"),
    api(desk.page, "reconciliation"),
  ]);
  const comparison = {
    paraphraseOnly: {
      id: "C0002",
      observationSummary: {
        materialCount: c2Disp.data.summary.recordCount,
        independentLineages: c2Disp.data.summary.independentLineages,
        copyCount: c2Disp.data.summary.copyCount,
        sceneTimeStatus: c2Disp.data.facts.find((f) => f.id === "scene-time").status,
      },
      investigation: {
        outcome: c2Case.data.assessment?.outcome ?? null,
        disputeBlocked: c2Case.data.disputeBrief.blocked,
        stage: c2Case.data.stage,
      },
      liabilityEligibility: {
        fine: c2Case.data.fine?.amount ?? null,
        rescue: c2Case.data.rescue?.amount ?? null,
        accountabilityRows: reconciliation.data.accountability.filter((row) => row.id === "C0002").length,
      },
    },
    independentObservationAdded: {
      id: "C0001",
      observationSummary: {
        materialCount: c1Disp.data.summary.recordCount,
        independentLineages: c1Disp.data.summary.independentLineages,
        copyCount: c1Disp.data.summary.copyCount,
        sceneTimeStatus: c1Disp.data.facts.find((f) => f.id === "scene-time").status,
        acceptedPosition: c1Disp.data.facts.find((f) => f.id === "scene-time").positions.find((p) => p.display === "08:10").lineageCount + " 个独立谱系",
      },
      investigation: {
        outcome: c1Case.data.assessment?.outcome ?? null,
        disputeBlocked: c1Case.data.disputeBrief.blocked,
        stage: c1Case.data.stage,
        ruling: c1Disp.data.facts.find((f) => f.id === "scene-time").ruling?.conclusion ?? null,
      },
      liabilityEligibility: {
        fine: c1Case.data.fine?.amount ?? null,
        rescue: c1Case.data.rescue?.amount ?? null,
        accountability: reconciliation.data.accountability.filter((row) => row.id === "C0001").map((row) => ({ fine: row.fine.assessed, rescue: row.rescue.assessed, missing: row.missing })),
      },
    },
  };
  assert.deepEqual(comparison.paraphraseOnly.observationSummary, {
    materialCount: 3, independentLineages: 1, copyCount: 2, sceneTimeStatus: "partial",
  });
  assert.equal(comparison.paraphraseOnly.investigation.outcome, "inconclusive");
  assert.equal(comparison.paraphraseOnly.investigation.disputeBlocked, true);
  assert.equal(comparison.paraphraseOnly.liabilityEligibility.fine, null);
  assert.equal(comparison.paraphraseOnly.liabilityEligibility.rescue, null);
  assert.equal(comparison.paraphraseOnly.liabilityEligibility.accountabilityRows, 0);
  assert.deepEqual(comparison.independentObservationAdded.observationSummary, {
    materialCount: 6, independentLineages: 4, copyCount: 2, sceneTimeStatus: "confirmed", acceptedPosition: "3 个独立谱系",
  });
  assert.equal(comparison.independentObservationAdded.investigation.outcome, "substantiated");
  assert.equal(comparison.independentObservationAdded.investigation.disputeBlocked, false);
  assert.equal(comparison.independentObservationAdded.investigation.ruling, "confirmed");
  assert.equal(comparison.independentObservationAdded.liabilityEligibility.fine, 1200);
  assert.equal(comparison.independentObservationAdded.liabilityEligibility.rescue, 8600);
  assert.equal(comparison.independentObservationAdded.liabilityEligibility.accountability[0].fine, 1200);
  assert.equal(comparison.independentObservationAdded.liabilityEligibility.accountability[0].rescue, 8600);

  const profiles = await Promise.all(clients.map((item) => item.finish()));
  for (const profile of profiles) {
    assert.deepEqual(profile.errors, [], "浏览器页面错误: " + profile.errors.join(" | "));
    assert.ok(profile.steps.every((row) => !row.overflow), "移动/桌面出现横向溢出");
  }
  const mobileProfile = profiles[0];
  const summaryStep = mobileProfile.steps.find((row) => row.title.includes("C0002"));
  const scriptBudget = summaryStep.scripts.rows.map((row) => ({ path: row.path, bytes: row.bytes }));
  for (const row of scriptBudget) assert.ok(row.bytes <= 14 * 1024, row.path + " 超过 14 KiB 脚本正文预算");
  assert.ok(scriptBudget.some((row) => row.path.includes("/case-detail-")), "未加载案卷摘要脚本块");
  assert.ok(scriptBudget.some((row) => row.path.includes("/disputes-")), "未加载争议事实延迟脚本块");

  console.log(
    JSON.stringify(
      {
        chromium: browser.version(),
        mobileViewport: "390x844",
        scriptBudget,
        comparison,
        mobileSteps: mobileProfile.steps.map((row) => ({ title: row.title, ms: row.ms, overflow: row.overflow, scriptsBytes: row.scripts.bytes })),
      },
      null,
      2,
    ),
  );
} finally {
  await Promise.all(clients.map((item) => item.close()));
  await new Promise((done) => server.close(done));
  await browser.close();
}
