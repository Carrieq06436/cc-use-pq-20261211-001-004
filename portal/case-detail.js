import { button, el, link, metrics, panel, status, table, minute } from "./ui.js";
import { get, query } from "./api.js";

const FACT_TONE = {
  conflicted: "bad",
  "single-source": "warn",
  consistent: "ok",
  confirmed: "ok",
  partial: "warn",
  rejected: "bad",
  reopened: "warn",
  empty: "muted",
};
function scopeSection(brief) {
  const box = el("section", { class: "scope-panel", "data-section": "confirmable-scope", "aria-label": "普通案卷摘要：目前可确认的范围" });
  box.append(el("h2", {}, "案卷摘要 · 目前可确认的范围"));
  if (!brief || !brief.hasFacts) {
    box.append(el("p", { class: "muted" }, "本案未登记结构化争议事实；可确认范围以调查引用的证据及其封印为准，证据正文按需展开。"));
    return box;
  }
  box.append(el("p", { class: "scope-lead ok" }, "已被材料支持的部分先记录："));
  box.append(el("ul", { class: "scope-list ok", "data-scope": "confirmable" }, ...brief.scope.confirmable.map((text) => el("li", {}, text))));
  if (brief.scope.pending.length) {
    box.append(el("p", { class: "scope-lead warn" }, "仍冲突或支持不足的部分（不得让行政或核算把整件当作已确认）："));
    box.append(el("ul", { class: "scope-list warn", "data-scope": "pending" }, ...brief.scope.pending.map((text) => el("li", {}, text))));
  }
  box.append(
    el(
      "div",
      { class: "fact-chips" },
      ...brief.facts.map((fact) => el("span", { class: "tag " + (FACT_TONE[fact.status] ?? "muted"), "data-fact-chip": fact.id }, fact.title + " · " + fact.statusLabel)),
    ),
    el(
      "p",
      { class: "muted" },
      "材料 " + brief.recordCount + " 条 · 独立来源谱系 " + brief.independentLineages + " 个 · 换写摘写副本 " + brief.copyCount + " 份（同一原记录的摘写不另计独立来源）",
    ),
  );
  box.append(
    brief.blocked
      ? el("p", { class: "notice", "data-scope-blocked": "true", role: "status" }, "争议事实尚未全部确认：调查只能记录上述可确认片段，行政处理与救援核算不得确认整件责任。")
      : el("p", { class: "status", "data-scope-blocked": "false" }, "登记的争议事实已一致或完成认定，可按引用证据进入调查确认。"),
  );
  return box;
}
export async function openEvidence(target, id, version, signal) {
  const page = await get("evidence?" + query({ id, version, size: 5 }), {
    signal,
  });
  const list = el("div");
  for (const file of page.items) {
    const reveal = button("展开 " + file.name),
      body = el("div");
    reveal.addEventListener("click", async () => {
      reveal.disabled = true;
      try {
        const content = await get("evidence-body?" + query({ id, version, evidence: file.id }), { signal });
        if (signal.aborted) return;
        body.replaceChildren(el("p", {}, content.body), el("p", { class: "muted" }, content.digest));
        reveal.hidden = true;
      } catch (error) {
        if (!signal.aborted) body.replaceChildren(status(error.message, true));
      } finally {
        reveal.disabled = false;
      }
    });
    list.append(panel(el("h3", {}, file.name + " · " + file.kind), el("p", {}, "来源 " + file.author + " · " + minute(file.created)), reveal, body));
  }
  target.replaceChildren(el("h2", {}, "原始证据 · 第 " + version + " 版"), list);
}
export async function detail(root, signal) {
  const id = new URLSearchParams(location.search).get("id");
  const data = await get("case?" + query({ id }), { signal });
  if (signal.aborted) return;
  const evidence = el("div"),
    show = button("按需查阅证据摘要");
  show.addEventListener("click", async () => {
    show.disabled = true;
    try {
      await openEvidence(evidence, id, data.revision, signal);
      show.hidden = true;
    } catch (error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message, true));
    } finally {
      show.disabled = false;
    }
  });
  const events = table(
    "案卷状态事件",
    ["版次", "时点", "办理", "阶段", "部门"],
    data.events.map((row) => [row.sequence, minute(row.minute), row.action, row.stage, row.actor]),
  );
  const assessment = data.assessment ? panel(el("h2", {}, "调查结论"), el("p", {}, data.assessment.summary), el("p", {}, data.assessment.outcome), el("p", { class: "muted" }, "引用证据封印 " + data.assessment.seal)) : null;

  const disputeArea = el("div");
  const disputePanel = panel(
    el("h2", { id: "disputes-title" }, "争议事实办理"),
    el("p", { class: "muted" }, "先看案卷摘要中的可确认范围；展开后选择具体事实，才读取该事实对应的材料正文。"),
    (() => {
      const open = button("展开争议事实" + (data.disputeBrief?.hasFacts ? "（" + data.disputeBrief.factCount + " 项）" : ""));
      open.setAttribute("data-open-disputes", "true");
      open.addEventListener("click", async () => {
        open.disabled = true;
        try {
          const { mountDisputes } = await import("./disputes.js");
          await mountDisputes(disputeArea, { id, signal });
          open.hidden = true;
        } catch (error) {
          if (!signal.aborted) disputeArea.replaceChildren(status(error.message, true));
        } finally {
          open.disabled = false;
        }
      });
      return open;
    })(),
    disputeArea,
  );
  disputePanel.setAttribute("id", "disputes");
  disputePanel.setAttribute("data-section", "disputes");

  root.replaceChildren(
    el("h1", {}, data.id + " · " + data.status),
    scopeSection(data.disputeBrief),
    panel(
      el("p", {}, data.source + " · " + data.point),
      metrics([
        ["发现", minute(data.observed)],
        ["登记", minute(data.created)],
        ["证据条数", data.evidenceCount],
        ["证据封印", data.evidenceSeal?.slice(0, 12)],
      ]),
      el("p", {}, data.summary),
      el("p", {}, link("到属地执法办理调查与争议认定", "/county")),
    ),
    assessment,
    disputePanel,
    panel(show, evidence),
    events,
  );
  if (location.hash === "#disputes") {
    const opener = disputePanel.querySelector("[data-open-disputes]");
    opener?.click();
    disputePanel.scrollIntoView();
  }
}
