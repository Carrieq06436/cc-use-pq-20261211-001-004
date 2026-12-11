import { el, button, field, form, input, metrics, panel, status, table, minute } from "./ui.js";
import { get, submitter } from "./api.js";

const TONE = {
  conflicted: "bad",
  "single-source": "warn",
  consistent: "ok",
  confirmed: "ok",
  partial: "warn",
  rejected: "bad",
  reopened: "warn",
  empty: "muted",
};
const KIND_LABEL = { "field-note": "现场记录", "photo-note": "照片说明", "witness-note": "目击摘要", "rescue-record": "救援记录" };

export function toneClass(status) {
  return TONE[status] ?? "muted";
}
function badge(fact) {
  return el("span", { class: "tag " + toneClass(fact.status), "data-status": fact.status }, fact.statusLabel);
}
function statRow(data) {
  return metrics([
    ["材料条数", data.summary.recordCount],
    ["同一观察簇", data.observations.length],
    ["独立来源谱系", data.summary.independentLineages],
    ["摘写副本", data.summary.copyCount],
    ["争议事实", data.summary.factCount],
    ["待决冲突", data.summary.conflictCount],
  ]);
}
function sourceTables(data) {
  return [
    table(
      "哪些记录指向同一个观察",
      ["观察簇", "记录数", "独立来源", "指向该观察的材料"],
      data.observations.map((row) => [row.key, row.recordCount, row.lineageCount, row.names.join("；")]),
    ),
    table(
      "原记录谱系：换写摘写不是第二来源",
      ["来源谱系", "原记录", "成员材料", "摘写副本", "独立性"],
      data.lineages.map((row) => [
        row.key,
        row.rootName,
        row.members.map((m) => m.name + (m.id === row.rootEvidenceId ? "（原据）" : "（摘写）")).join("；"),
        row.copyCount,
        "1 个独立来源",
      ]),
    ),
  ];
}
function timelineTable(data) {
  return table(
    "材料与办理先后",
    ["先后", "时点", "事项", "类型", "说明"],
    data.timeline.map((node, index) => [
      String(index + 1),
      minute(node.minute),
      node.title,
      { evidence: "材料", finding: "认定", review: "复核" }[node.kind] ?? node.kind,
      node.detail ?? "—",
    ]),
  );
}
function materialsPanel(id, factId, signal) {
  const box = el("div", { class: "fact-materials", "data-materials-for": factId });
  box.append(status("正在读取该事实对应的原据正文…"));
  get("dispute-materials?" + new URLSearchParams({ id, fact: factId }).toString(), { signal })
    .then((page) => {
      if (signal.aborted) return;
      box.replaceChildren(
        el("h4", {}, "选择事实后读取的原据正文 · " + page.title),
        ...page.items.map((item) =>
          panel(
            el("h5", {}, item.name + " · " + (KIND_LABEL[item.kind] ?? item.kind) + (item.originRef ? " · 转述 " + item.originRef : item.ref ? " · 原记录 " + item.ref : "")),
            el("p", { class: "material-body", "data-evidence-id": item.id }, item.body),
            el("p", { class: "muted" }, "形成 " + minute(item.created) + " · " + item.author + " · 谱系 " + (item.lineageKey || "—") + " · 摘要 " + item.digest.slice(0, 12)),
          ),
        ),
      );
    })
    .catch((error) => {
      if (!signal.aborted) box.replaceChildren(status(error.message, true));
    });
  return box;
}
function rulingForm(fact, ctx, signal, feedback, reload) {
  const decisionControls = fact.claims.map((claim) => {
    const select = document.createElement("select");
    select.name = "decision_" + claim.evidenceId;
    select.setAttribute("data-claim-decision", claim.evidenceId);
    for (const [value, label] of [
      ["", "未逐项认定"],
      ["support", "采信"],
      ["reject", "不采信"],
    ]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    if (claim.decision) select.value = claim.decision;
    return field("认定 " + claim.evidenceId + "《" + claim.evidenceName + "》（主张 " + claim.display + "）", select);
  });
  const basis = el("textarea", { name: "basis", required: true, maxlength: 500 }, "逐项说明哪些材料采信、哪些不采信，以及依据（如时点性质、独立印证、原记录谱系）");
  const conclusionSelect = document.createElement("select");
  conclusionSelect.name = "conclusion";
  for (const [value, label] of [
    ["confirmed", "整体确认（矛盾取值已排除且有两个独立谱系）"],
    ["partial", "部分确认（只记录有支撑的片段）"],
    ["rejected", "不予采信（该事实不成立）"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    conclusionSelect.append(option);
  }
  if (fact.ruling?.conclusion) conclusionSelect.value = fact.ruling.conclusion;
  const sender = submitter({ feedback, signal, onSuccess: reload });
  return form(
    [
      el("h4", {}, "调查员认定 · " + fact.title),
      ...decisionControls,
      field("支持与不采信的依据", basis),
      field("认定结论", conclusionSelect),
    ],
    "记录争议认定",
    (values) => {
      const decisions = fact.claims.map((claim) => ({ evidenceId: claim.evidenceId, decision: values["decision_" + claim.evidenceId] }));
      if (decisions.some((item) => !item.decision)) {
        feedback.replaceChildren(status("请对该事实下的每一条材料选择采信或不采信。", true));
        return;
      }
      return sender.send({
        action: "ruleDispute",
        actor: "county",
        id: ctx.id,
        revision: ctx.revision,
        minute: ctx.minute,
        factId: fact.id,
        conclusion: values.conclusion,
        summary: values.basis,
        decisions,
      });
    },
  );
}
function supplementForm(data, ctx, signal, feedback, reload) {
  const name = input("name", "独立核对材料记录", { maxlength: 80, required: true });
  const kind = document.createElement("select");
  kind.name = "kind";
  for (const [value, label] of Object.entries(KIND_LABEL)) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    kind.append(option);
  }
  const body = el("textarea", { name: "body", required: true, maxlength: 1500 }, "登记新补入的核对材料正文：来源、核对方式与所见内容。");
  const fact = document.createElement("select");
  fact.name = "fact";
  for (const item of data.facts) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.title + "（" + item.statusLabel + "）";
    fact.append(option);
  }
  const value = input("value", 490, { type: "number", min: 0, max: 1440, required: true });
  const obsKey = input("obsKey", data.observations[0]?.key ?? "OBS-MA-NORTH-20261211", { maxlength: 60, required: true });
  const lineageKey = input("lineageKey", "LINE-VERIFY-" + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase(), {
    maxlength: 60,
    required: true,
  });
  const sender = submitter({ feedback, signal, onSuccess: reload });
  return panel(
    el("h3", {}, "补入新的核对材料（形成新的独立观察谱系）"),
    form(
      [
        field("材料名称", name),
        field("证据类型", kind),
        field("材料正文（提交后才在事实视图中按选择读取）", body),
        el("div", { class: "grid" }, field("对应争议事实", fact), field("主张现场时点（分钟）", value)),
        el("div", { class: "grid" }, field("同一观察簇键", obsKey), field("新来源谱系键（不得沿用原记录谱系）", lineageKey)),
      ],
      "补入独立核对材料",
      (values) =>
        sender.send({
          action: "evidence",
          actor: "county",
          id: ctx.id,
          revision: ctx.revision,
          minute: ctx.minute,
          evidence: {
            name: values.name,
            kind: values.kind,
            body: values.body,
            obsKey: values.obsKey,
            lineageKey: values.lineageKey,
            claims: [{ fact: values.fact, value: Number(values.value), display: minute(Number(values.value)) }],
          },
        }),
    ),
  );
}
export async function mountDisputes(root, options) {
  const { id, signal, actor = null } = options;
  const ctx = { id, revision: options.revision ?? 0, minute: options.now ?? 0 };
  const feedback = el("div", { "aria-live": "polite" });
  const view = el("div");
  root.replaceChildren(feedback, view);
  let data = null,
    selectedId = options.initialFact ?? null;

  async function load() {
    const fresh = await get("disputes?" + new URLSearchParams({ id }).toString(), { signal });
    if (signal.aborted) return;
    data = fresh;
    ctx.revision = fresh.revision;
    ctx.minute = fresh.minute;
    render();
  }
  function renderFactCard(fact) {
    const selected = fact.id === selectedId;
    const head = button("", "button");
    head.className = "fact-select";
    head.setAttribute("data-fact-id", fact.id);
    head.setAttribute("aria-expanded", String(selected));
    head.append(el("span", { class: "fact-select-title" }, fact.title + (fact.material ? "（关键事实）" : ""))), badge(fact), el("span", { class: "muted fact-values" }, fact.positions.map((p) => p.display + "·" + p.lineageCount + "源").join(" / "));
    head.addEventListener("click", () => {
      selectedId = fact.id;
      render();
    });
    const card = el("section", { class: "fact-card" + (selected ? " selected" : ""), "data-fact-card": fact.id }, head);
    if (selected) {
      const detail = el("div", { class: "fact-detail" });
      detail.append(
        table(
          "该事实的取值主张与独立来源",
          ["取值", "独立谱系", "支撑材料", "当前认定"],
          fact.positions.map((position) => [
            position.display,
            position.lineageCount + " 个",
            position.evidenceNames.join("；"),
            position.claims.map((claim) => (claim.decision === "support" ? "采信" : claim.decision === "reject" ? "不采信" : "未认定")).join("、"),
          ]),
        ),
        materialsPanel(id, fact.id, signal),
      );
      if (fact.ruling) {
        detail.append(
          panel(
            el("h4", {}, "最近认定 · " + fact.ruling.conclusionLabel),
            el("p", {}, fact.ruling.summary),
            el("p", { class: "muted" }, fact.ruling.department + " · " + minute(fact.ruling.minute)),
          ),
        );
      }
      if (actor === "county" && ["signal", "investigating"].includes(data.stage)) {
        detail.append(rulingForm(fact, ctx, signal, feedback, load));
      } else if (actor === "county") {
        detail.append(status("案卷已推进，争议认定窗口关闭；如需改认请由监督或新版本核对流程处理。"));
      }
      card.append(detail);
    }
    return card;
  }
  function render() {
    if (!data) return;
    view.replaceChildren(
      statRow(data),
      panel(el("h2", {}, "观察归属与来源独立性"), ...sourceTables(data)),
      panel(
        el("h2", {}, "争议事实（选择一项后才读取该事实的材料正文）"),
        el("p", { class: "muted" }, "摘要与类型数量只帮助阅读；同一原记录的换写摘写共享谱系，不计第二独立来源。"),
        ...data.facts.map(renderFactCard),
      ),
      actor === "county" && ["signal", "investigating"].includes(data.stage) ? supplementForm(data, ctx, signal, feedback, load) : null,
      panel(el("h2", {}, "时间先后与办理轨迹"), timelineTable(data)),
    );
  }
  await load();
  return { reload: load };
}

/* 监督岗在岗位页提出现场事实复核（只记录复核请求，不改变阶段）。 */
export function factReviewForm({ id, facts, revision, now, send }) {
  const fact = document.createElement("select");
  fact.name = "factId";
  for (const item of facts) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.title + "（" + item.statusLabel + "）";
    fact.append(option);
  }
  const summary = el("input", { name: "summary", maxlength: 300, required: true, placeholder: "复核意见：请按材料形成先后核对现场时点" });
  return form(
    [field("要求复核的现场事实", fact), field("复核意见", summary)],
    "提出事实复核",
    (values) =>
      send({
        action: "factReview",
        actor: "oversight",
        id,
        revision,
        minute: now,
        factId: values.factId,
        summary: values.summary,
      }),
  );
}
