import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply } from "../casework/workflow.js";
import { buildSeededState } from "../casework/seed.js";
import { analyzeDisputes, disputeGate } from "../intake/disputes.js";
import { detail, disputesView, disputeMaterials } from "../casework/projections.js";
import { integrity } from "../casework/integrity.js";
import { reconcile } from "../casework/reconciliation.js";
import { createApp } from "../casework/server.js";

function driver(state) {
  return {
    state: () => state,
    step(raw) {
      const result = apply(state, { revision: state.revision, minute: state.minute, ...raw });
      state = result.state;
      return result.receipt;
    },
    reject(raw, code) {
      const before = state;
      assert.throws(() => this.step(raw), (error) => error.code === code);
      assert.equal(state, before);
    },
  };
}

test("种子场景区分同一观察簇与同原记录谱系，摘写不计独立来源", () => {
  const app = driver(buildSeededState()),
    state = app.state();
  const ma = analyzeDisputes(state.cases.C0001);
  assert.equal(ma.observations.length, 1);
  assert.equal(ma.observations[0].key, "OBS-MA-NORTH-20261211");
  assert.equal(ma.observations[0].recordCount, 5);
  assert.equal(ma.observations[0].lineageCount, 3);
  const witness = ma.lineages.find((row) => row.key === "LINE-WIT-MA-ORIG-01");
  assert.equal(witness.memberCount, 3);
  assert.equal(witness.copyCount, 2);
  assert.equal(witness.rootEvidenceId, "E0001");
  const time = ma.facts.find((fact) => fact.id === "scene-time");
  assert.equal(time.status, "conflicted");
  assert.deepEqual(
    time.positions.map((p) => [p.display, p.lineageCount]),
    [
      ["08:10", 2],
      ["08:40", 1],
    ],
  );
  assert.deepEqual(disputeGate(state.cases.C0001).reasons, ["现场时点（事实冲突中）"]);

  const mb = analyzeDisputes(state.cases.C0002);
  assert.equal(mb.lineages.length, 1);
  assert.equal(mb.lineages[0].copyCount, 2);
  const mbTime = mb.facts.find((fact) => fact.id === "scene-time");
  assert.equal(mbTime.status, "single-source");
  assert.equal(disputeGate(state.cases.C0002).blocked, true);
});

test("只有转述的案卷被争议门拦截，部分认定后只能待补证，责任不予开放", () => {
  const app = driver(buildSeededState());
  app.reject(
    {
      action: "assess", actor: "county", id: "C0002", minute: 506, outcome: "substantiated",
      summary: "凭三份摘写确认", evidenceIds: ["E0006", "E0007", "E0008"],
    },
    "dispute",
  );
  const claims = analyzeDisputes(app.state().cases.C0002).facts.find((f) => f.id === "scene-time").claims;
  app.reject(
    {
      action: "ruleDispute", actor: "county", id: "C0002", minute: 507, factId: "scene-time",
      conclusion: "confirmed", summary: "三份材料一致就整体确认，忽视谱系",
      decisions: claims.map((c) => ({ evidenceId: c.evidenceId, decision: "support" })),
    },
    "ruling",
  );
  app.step({
    action: "ruleDispute", actor: "county", id: "C0002", minute: 508, factId: "scene-time",
    conclusion: "partial", summary: "仅有同一份目击原记录谱系，两份摘写不独立，先登记转述片段。",
    decisions: claims.map((c) => ({ evidenceId: c.evidenceId, decision: "support" })),
  });
  assert.equal(analyzeDisputes(app.state().cases.C0002).facts.find((f) => f.id === "scene-time").status, "partial");
  app.step({
    action: "assess", actor: "county", id: "C0002", minute: 509, outcome: "inconclusive",
    summary: "独立观察不足，待补证", evidenceIds: ["E0006", "E0007", "E0008"],
  });
  assert.equal(app.state().cases.C0002.stage, "review");
  app.reject(
    { action: "fine", actor: "county", id: "C0002", minute: 510, amount: 500, reference: "R-X" },
    "stage",
  );
  app.reject(
    { action: "cost", actor: "rescue", id: "C0002", minute: 510, operationId: "RES-X", minutes: 1, amount: 10 },
    "stage",
  );
});

test("补入真正独立的核对材料并逐项认定后，调查确认与双项责任依次开放", () => {
  const app = driver(buildSeededState());
  app.reject(
    {
      action: "assess", actor: "county", id: "C0001", minute: 511, outcome: "substantiated",
      summary: "未认定就确认", evidenceIds: ["E0001", "E0002", "E0003", "E0004", "E0005"],
    },
    "dispute",
  );
  app.step({
    action: "evidence", actor: "county", id: "C0001", minute: 511,
    evidence: {
      name: "雾松岭北线独立复核记录", kind: "field-note",
      body: "属地核查员依据轨迹与照片时间戳独立复核，08:10 成立；08:40 为交接时点。",
      ref: "V-CHECK-MA-01", lineageKey: "LINE-VERIFY-MA-01", obsKey: "OBS-MA-NORTH-20261211",
      claims: [{ fact: "scene-time", value: 490, display: "08:10" }],
    },
  });
  const fact = analyzeDisputes(app.state().cases.C0001).facts.find((f) => f.id === "scene-time");
  assert.equal(fact.positions.find((p) => p.display === "08:10").lineageCount, 3);
  app.reject(
    {
      action: "ruleDispute", actor: "county", id: "C0001", minute: 512, factId: "scene-time",
      conclusion: "confirmed", summary: "漏认定一条材料",
      decisions: fact.claims.slice(0, -1).map((c) => ({ evidenceId: c.evidenceId, decision: "support" })),
    },
    "ruling",
  );
  app.reject(
    {
      action: "ruleDispute", actor: "county", id: "C0001", minute: 512, factId: "scene-time",
      conclusion: "confirmed", summary: "两条取值都保留且都采信，无法排除矛盾。",
      decisions: fact.claims.map((c) => ({ evidenceId: c.evidenceId, decision: "support" })),
    },
    "ruling",
  );
  app.step({
    action: "ruleDispute", actor: "county", id: "C0001", minute: 512, factId: "scene-time",
    conclusion: "confirmed",
    summary: "08:10 有目击原记录谱系、巡护记录与新补独立复核三个来源印证；08:40 是救援接警交接时点，对 E0005 不予采信。",
    decisions: fact.claims.map((c) => ({ evidenceId: c.evidenceId, decision: c.evidenceId === "E0005" ? "reject" : "support" })),
  });
  const resolved = analyzeDisputes(app.state().cases.C0001);
  assert.equal(resolved.facts.find((f) => f.id === "scene-time").status, "confirmed");
  assert.equal(disputeGate(app.state().cases.C0001).blocked, false);
  app.step({
    action: "assess", actor: "county", id: "C0001", minute: 513, outcome: "substantiated",
    summary: "争议认定后确认风险属实",
    evidenceIds: ["E0001", "E0002", "E0003", "E0004", "E0005", "E0009"],
  });
  assert.equal(app.state().cases.C0001.stage, "dual");
  assert.equal(app.state().cases.C0001.assessment.dispute.blocked, false);
  app.step({ action: "fine", actor: "county", id: "C0001", minute: 514, amount: 1200, reference: "SYN-RULE-MA-1" });
  app.step({ action: "cost", actor: "rescue", id: "C0001", minute: 515, operationId: "RES-DEMO-MA-01", minutes: 130, amount: 8600 });
  assert.equal(integrity(app.state()).failed, 0);
  const report = reconcile(app.state());
  assert.deepEqual(
    report.accountability.map((row) => [row.id, row.fine.assessed, row.rescue.assessed]),
    [["C0001", 1200, 8600]],
  );
});

test("监督岗事实复核记录进入时间线，事件带事实编号且按先后排序", () => {
  const app = driver(buildSeededState());
  app.step({
    action: "factReview", actor: "oversight", id: "C0001", minute: 520, factId: "scene-time",
    summary: "请监管复核08:10与08:40的先后与来源性质。",
  });
  const analysis = analyzeDisputes(app.state().cases.C0001);
  const reviewNode = analysis.timeline.at(-1);
  assert.equal(reviewNode.kind, "review");
  assert.equal(reviewNode.factId, "scene-time");
  const minutes = analysis.timeline.map((node) => node.minute);
  assert.deepEqual(minutes, [...minutes].sort((a, b) => a - b));
  const event = app.state().events.at(-1);
  assert.equal(event.action, "factReview");
  assert.equal(event.factId, "scene-time");
  app.reject(
    { action: "factReview", actor: "county", id: "C0001", minute: 521, factId: "scene-time", summary: "岗位无权" },
    "role",
  );
});

test("争议投影不含正文，事实材料按所选事实过滤并在选择后才可读取", () => {
  const state = buildSeededState();
  const caseView = detail(state, "C0001");
  assert.equal(caseView.evidence[0].body, undefined);
  assert.equal(JSON.stringify(disputesView(state, "C0001")).includes("原话登记"), false);
  const timeMaterials = disputeMaterials(state, "C0001", "scene-time");
  assert.deepEqual(timeMaterials.items.map((item) => item.id), ["E0001", "E0002", "E0003", "E0004", "E0005"]);
  assert.ok(timeMaterials.items.every((item) => typeof item.body === "string" && item.body.length > 0));
  const stateMaterials = disputeMaterials(state, "C0001", "hazard-state");
  assert.deepEqual(stateMaterials.items.map((item) => item.id), ["E0001", "E0002", "E0003", "E0004"]);
  assert.throws(() => disputeMaterials(state, "C0001", "nope"), { code: "fact", status: 404 });
  assert.equal(caseView.disputeBrief.scope.confirmable.length > 0, true);
});

test("种子开关让 HTTP 应用自带两份对照案卷并提供争议接口", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mountain-dispute-http-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createApp(root, ":memory:", { seed: true });
  await new Promise((resolve, reject) => {
    app.once("error", reject);
    app.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const base = "http://127.0.0.1:" + app.address().port + "/api/";
  const cases = await (await fetch(base + "cases")).json();
  assert.deepEqual(cases.cases.map((row) => row.id), ["C0002", "C0001"]);
  const disputes = await (await fetch(base + "disputes?id=C0001")).json();
  assert.equal(disputes.summary.blocked, true);
  assert.equal(JSON.stringify(disputes).includes("R-HANDOVER-MA-01｜合成"), false);
  const materials = await (await fetch(base + "dispute-materials?id=C0001&fact=scene-time")).json();
  assert.equal(materials.items.length, 5);
  assert.ok(materials.items.some((item) => item.body.includes("08:40")));
  const bad = await fetch(base + "dispute-materials?id=C0001&fact=missing");
  assert.equal(bad.status, 404);
});
