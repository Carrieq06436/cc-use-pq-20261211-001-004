import { assertThat, text } from "./guards.js";

/*
 * 争议事实与来源谱系分析（纯函数，不读取证据正文）。
 *
 * 一条证据可以携带两类结构化归属：
 *  - obsKey：指向同一个现场观察（同一处风险、同一次所见）的记录簇；
 *  - lineageKey：同一条原记录的来源谱系。原记录与换写摘写共享 lineageKey，
 *    因此摘写再多也只算一个独立来源。
 * 证据还可以携带 claims：它对某一项争议事实给出的取值（如现场时点 490）。
 */

export const FACT_STATUS = {
  conflicted: { label: "事实冲突中", tone: "bad" },
  "single-source": { label: "仅单一来源", tone: "warn" },
  consistent: { label: "多源一致", tone: "ok" },
  confirmed: { label: "已认定确认", tone: "ok" },
  partial: { label: "部分确认", tone: "warn" },
  rejected: { label: "不予采信", tone: "bad" },
  reopened: { label: "新材料待认定", tone: "warn" },
  empty: { label: "暂无主张", tone: "muted" },
};
export const RULING_CONCLUSIONS = {
  confirmed: "整体确认",
  partial: "部分确认",
  rejected: "不予采信",
};
const BLOCKING_STATUS = new Set(["conflicted", "single-source", "partial", "rejected", "reopened", "empty"]);
const KEY_PATTERN = /^[\w-]{1,60}$/;
const FACT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}$/;

export function clock(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return String(value ?? "—");
  return String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
}
export function valueKey(value) {
  if (typeof value === "number") return "num:" + value;
  return "str:" + String(value).trim().toLocaleLowerCase("zh-CN");
}
export function displayValue(claim) {
  if (typeof claim.display === "string" && claim.display.trim()) return claim.display.trim().slice(0, 40);
  return clock(claim.value);
}
export function optionalKey(value, label) {
  if (value === undefined || value === null || value === "") return null;
  const key = text(value, label, 60);
  assertThat(KEY_PATTERN.test(key), "provenance", label + " 只能包含字母、数字、下划线或连字符");
  return key;
}
export function optionalRef(value, label) {
  if (value === undefined || value === null || value === "") return null;
  return text(value, label, 60);
}
export function normalizeFactDefs(raw) {
  if (raw === undefined || raw === null) return [];
  assertThat(Array.isArray(raw) && raw.length <= 12, "fact", "争议事实定义无效");
  return raw.map((item) => {
    const id = text(item?.id, "争议事实编号", 30);
    assertThat(FACT_ID_PATTERN.test(id), "fact", "争议事实编号无效");
    const title = text(item?.title, "争议事实名称", 40);
    const kind = ["time", "state", "text"].includes(item?.kind) ? item.kind : "text";
    return { id, title, kind, material: item?.material !== false };
  });
}
export function normalizeClaims(raw) {
  if (!Array.isArray(raw)) return [];
  assertThat(raw.length <= 8, "claim", "每项证据最多登记八项事实主张");
  return raw.map((item) => {
    const fact = text(item?.fact, "争议事实编号", 30);
    assertThat(FACT_ID_PATTERN.test(fact), "claim", "争议事实编号无效");
    const hasNumber = typeof item?.value === "number" && Number.isFinite(item.value);
    const hasText = typeof item?.value === "string" && item.value.trim();
    assertThat(hasNumber || hasText, "claim", "事实取值无效");
    const value = hasNumber ? item.value : item.value.trim().slice(0, 60);
    return { fact, value, display: typeof item?.display === "string" ? item.display.trim().slice(0, 40) : undefined };
  });
}

function fileMeta(file) {
  return {
    evidenceId: file.id,
    evidenceName: file.name,
    kind: file.kind,
    author: file.author,
    minute: file.created,
    digest: file.digest,
    ref: file.ref ?? null,
    obsKey: file.obsKey ?? null,
    lineageKey: file.lineageKey || "ev:" + file.id,
    originRef: file.originRef ?? null,
  };
}
function latestFinding(record, factId) {
  const findings = record.disputeFindings ?? [];
  for (let i = findings.length - 1; i >= 0; i--) if (findings[i].factId === factId) return findings[i];
  return null;
}
function buildFact(def, rows, finding, evidenceOrder) {
  const claims = rows.map((row) => ({ ...row, key: valueKey(row.value), display: displayValue(row) }));
  const decisionOf = new Map();
  if (finding) for (const decision of finding.decisions ?? []) decisionOf.set(decision.evidenceId, decision.decision);
  const addressed = claims.every((claim) => decisionOf.has(claim.evidenceId));
  const positionsMap = new Map();
  for (const claim of claims) {
    if (!positionsMap.has(claim.key)) {
      positionsMap.set(claim.key, { key: claim.key, value: claim.value, display: claim.display, claims: [] });
    }
    positionsMap.get(claim.key).claims.push(claim);
  }
  const positions = [...positionsMap.values()].map((position) => {
    const lineageKeys = [...new Set(position.claims.map((claim) => claim.lineageKey))];
    return {
      key: position.key,
      value: position.value,
      display: position.display,
      claims: position.claims,
      evidenceIds: position.claims.map((claim) => claim.evidenceId),
      evidenceNames: position.claims.map((claim) => claim.evidenceName),
      lineageKeys,
      lineageCount: lineageKeys.length,
      claimIds: position.claims.map((claim) => claim.evidenceId),
    };
  });
  const unaddressedClaimIds = claims.filter((claim) => !decisionOf.has(claim.evidenceId)).map((claim) => claim.evidenceId);
  let status;
  if (finding && addressed) {
    status = finding.conclusion === "confirmed" ? "confirmed" : finding.conclusion === "rejected" ? "rejected" : "partial";
  } else if (finding && unaddressedClaimIds.length) {
    status = "reopened";
  } else if (positions.length > 1) {
    status = "conflicted";
  } else if (positions.length === 1) {
    status = positions[0].lineageCount >= 2 ? "consistent" : "single-source";
  } else {
    status = "empty";
  }
  const effectiveClaims = claims.filter((claim) => decisionOf.get(claim.evidenceId) !== "reject");
  const supportedPositions = positions
    .map((position) => ({
      ...position,
      effective: position.claims.some((claim) => decisionOf.get(claim.evidenceId) !== "reject"),
    }))
    .filter((position) => position.effective);
  return {
    id: def?.id ?? claims[0]?.fact ?? "fact",
    title: def?.title ?? claims[0]?.fact ?? "争议事实",
    material: def ? def.material !== false : true,
    kind: def?.kind ?? (typeof claims[0]?.value === "number" ? "time" : "text"),
    status,
    statusLabel: FACT_STATUS[status]?.label ?? status,
    claims: claims.map((claim) => ({ ...claim, decision: decisionOf.get(claim.evidenceId) ?? null })),
    positions,
    supportedPositions,
    ruling: finding
      ? {
          id: finding.id,
          conclusion: finding.conclusion,
          conclusionLabel: RULING_CONCLUSIONS[finding.conclusion] ?? finding.conclusion,
          summary: finding.summary,
          department: finding.department,
          actor: finding.actor,
          minute: finding.minute,
          atOrder: evidenceOrder,
        }
      : null,
    unaddressedClaimIds,
  };
}

function buildObservations(files) {
  const groups = new Map();
  files.forEach((file, index) => {
    if (!file.obsKey) return;
    if (!groups.has(file.obsKey)) groups.set(file.obsKey, { key: file.obsKey, evidenceIds: [], names: [], lineageKeys: [], minutes: [], order: index });
    const group = groups.get(file.obsKey);
    group.evidenceIds.push(file.id);
    group.names.push(file.name);
    group.lineageKeys.push(file.lineageKey || "ev:" + file.id);
    group.minutes.push(file.created);
  });
  return [...groups.values()].map((group) => ({
    ...group,
    recordCount: group.evidenceIds.length,
    lineageKeys: [...new Set(group.lineageKeys)],
    lineageCount: new Set(group.lineageKeys).size,
    minutes: group.minutes,
  }));
}
function buildLineages(files) {
  const groups = new Map();
  files.forEach((file, index) => {
    const key = file.lineageKey || "ev:" + file.id;
    if (!groups.has(key)) groups.set(key, { key, members: [], order: index });
    groups.get(key).members.push({
      id: file.id,
      name: file.name,
      kind: file.kind,
      created: file.created,
      ref: file.ref ?? null,
      role: file.originRef ? "copy" : "root",
      order: index,
    });
  });
  return [...groups.values()]
    .map((group) => {
      const members = [...group.members].sort((a, b) => a.created - b.created || a.order - b.order);
      const root = members[0];
      return {
        key: group.key,
        rootEvidenceId: root.id,
        rootName: root.name,
        rootRef: root.ref,
        rootCreated: root.created,
        members,
        memberCount: members.length,
        copyCount: members.filter((member) => member.role === "copy" || member.id !== root.id).length,
      };
    })
    .sort((a, b) => a.rootCreated - b.rootCreated || a.rootEvidenceId.localeCompare(b.rootEvidenceId));
}
function buildTimeline(record, facts) {
  const nodes = [];
  record.evidence.forEach((file, index) => {
    const claims = (file.claims ?? []).map((claim) => (typeof claim.value === "number" ? clock(claim.value) : displayValue(claim)));
    nodes.push({
      order: index,
      kind: "evidence",
      minute: file.created,
      title: "材料形成 · " + file.name,
      detail: file.kind + " / " + file.author + (claims.length ? " · 主张时点或取值 " + claims.join("、") : ""),
      evidenceId: file.id,
    });
  });
  for (const finding of record.disputeFindings ?? []) {
    const fact = facts.find((item) => item.id === finding.factId);
    nodes.push({
      order: 1000 + (record.disputeFindings.indexOf(finding) ?? 0),
      kind: "finding",
      minute: finding.minute,
      title: "调查认定 · " + (fact?.title ?? finding.factId) + "（" + (RULING_CONCLUSIONS[finding.conclusion] ?? finding.conclusion) + "）",
      detail: finding.summary,
      factId: finding.factId,
    });
  }
  for (const review of record.factReviews ?? []) {
    const index = (record.factReviews ?? []).indexOf(review);
    const fact = facts.find((item) => item.id === review.factId);
    nodes.push({
      order: 2000 + index,
      kind: "review",
      minute: review.minute,
      title: "监管事实复核 · " + (fact?.title ?? review.factId),
      detail: review.department + "：" + review.summary,
      factId: review.factId,
    });
  }
  return nodes.sort((a, b) => a.minute - b.minute || a.order - b.order);
}

function buildScope(facts, lineages) {
  const rootNameOf = new Map(lineages.map((lineage) => [lineage.key, lineage.rootName]));
  const confirmable = [];
  const pending = [];
  for (const fact of facts) {
    const title = fact.title;
    if (fact.status === "consistent") {
      confirmable.push("「" + title + "」各独立来源一致：" + fact.positions.map((p) => p.display).join("、") + "（" + fact.positions[0]?.lineageCount + " 个来源谱系）");
    } else if (fact.status === "confirmed" && fact.ruling) {
      const accepted = fact.supportedPositions.map((p) => p.display).join("、") || fact.positions.map((p) => p.display).join("、");
      confirmable.push("「" + title + "」已按认定确认：" + accepted + "（" + fact.ruling.department + "采信，依据：" + fact.ruling.summary.slice(0, 80) + "）");
    } else if (fact.status === "conflicted") {
      for (const position of fact.positions) {
        confirmable.push(
          "「" + title + "」可先登记的支撑片段：" + position.display + "，有 " + position.lineageCount + " 个独立来源（" + position.evidenceNames.join("、") + "）",
        );
      }
      pending.push("「" + title + "」矛盾取值 " + fact.positions.map((p) => p.display).join(" 对 ") + " 尚未排除，冲突解决前不得把该事实整件确认");
    } else if (fact.status === "single-source") {
      const position = fact.positions[0],
        rootName = rootNameOf.get(position.lineageKeys[0]) ?? position.evidenceNames[0];
      confirmable.push(
        "「" + title + "」可登记为转述线索：" + position.display + "（唯一原记录谱系《" + rootName + "》；" + fact.claims.length + " 条材料中的摘写均为同一原记录换写，不另计独立来源）",
      );
      pending.push("「" + title + "」缺独立观察核对，仅靠转述不能确认");
    } else if (fact.status === "partial" && fact.ruling) {
      const accepted = fact.supportedPositions.filter((p) => p.effective).map((p) => p.display).join("、");
      confirmable.push((accepted ? "「" + title + "」已记录部分确认：" + accepted : "「" + title + "」已记录部分认定") + "（依据：" + fact.ruling.summary.slice(0, 80) + "）");
      pending.push("「" + title + "」尚有未支持或未核部分，整件仍不能确认");
    } else if (fact.status === "rejected" && fact.ruling) {
      pending.push("「" + title + "」调查决定不予采信：" + fact.ruling.summary.slice(0, 100));
    } else if (fact.status === "reopened") {
      pending.push("「" + title + "」补入了新材料（" + fact.unaddressedClaimIds.join("、") + "），需重新逐项说明采信依据");
    }
  }
  const text = [
    confirmable.length ? "目前可确认范围：" + confirmable.join("；") + "。" : "目前尚无经独立材料支持、可记录的争议事实片段。",
    pending.length ? "尚不能确认：" + pending.join("；") + "。" : "",
  ]
    .filter(Boolean)
    .join("");
  return { confirmable, pending, text };
}

export function analyzeDisputes(record) {
  const files = record.evidence ?? [];
  const rows = [];
  for (const file of files) {
    const meta = fileMeta(file);
    for (const claim of file.claims ?? []) rows.push({ ...meta, ...claim });
  }
  const defs = new Map((record.factDefs ?? []).map((item) => [item.id, item]));
  const factIds = [...new Set([...rows.map((row) => row.fact), ...defs.keys()])];
  const facts = factIds.map((id) => buildFact(defs.get(id), rows.filter((row) => row.fact === id), latestFinding(record, id), files.length));
  const observations = buildObservations(files);
  const lineages = buildLineages(files);
  const timeline = buildTimeline(record, facts);
  const scope = buildScope(facts, lineages);
  const materialFacts = facts.filter((fact) => fact.material);
  const blockingFacts = materialFacts.filter((fact) => BLOCKING_STATUS.has(fact.status));
  return {
    facts,
    observations,
    lineages,
    timeline,
    scope,
    summary: {
      recordCount: files.length,
      claimCount: rows.length,
      factCount: facts.length,
      materialCount: materialFacts.length,
      conflictCount: facts.filter((fact) => fact.status === "conflicted").length,
      blocked: blockingFacts.length > 0,
      ready: materialFacts.length > 0 && blockingFacts.length === 0,
      independentLineages: lineages.length,
      copyCount: lineages.reduce((sum, lineage) => sum + lineage.copyCount, 0),
      blockingFactIds: blockingFacts.map((fact) => fact.id),
    },
  };
}

export function disputeBrief(record) {
  const analysis = analyzeDisputes(record);
  return {
    hasFacts: analysis.facts.length > 0,
    factCount: analysis.summary.factCount,
    conflictCount: analysis.summary.conflictCount,
    blocked: analysis.summary.blocked,
    ready: analysis.summary.ready,
    independentLineages: analysis.summary.independentLineages,
    recordCount: analysis.summary.recordCount,
    copyCount: analysis.summary.copyCount,
    scope: analysis.scope,
    facts: analysis.facts.map((fact) => ({
      id: fact.id,
      title: fact.title,
      material: fact.material,
      status: fact.status,
      statusLabel: fact.statusLabel,
      kind: fact.kind,
      values: fact.positions.map((position) => position.display),
      lineageCount: Math.max(...fact.positions.map((position) => position.lineageCount), 0),
    })),
  };
}

export function disputeGate(record) {
  const analysis = analyzeDisputes(record);
  const blocking = analysis.facts.filter((fact) => fact.material && BLOCKING_STATUS.has(fact.status));
  return {
    blocked: blocking.length > 0,
    reasons: blocking.map((fact) => fact.title + "（" + fact.statusLabel + "）"),
    analysis,
  };
}

/* 校验并规范化一次争议认定办理。返回可直接落库的 finding 片段。 */
export function prepareFinding(record, raw) {
  const analysis = analyzeDisputes(record);
  const fact = analysis.facts.find((item) => item.id === raw.factId);
  assertThat(fact, "fact", "找不到对应的争议事实", 404);
  assertThat(["confirmed", "partial", "rejected"].includes(raw.conclusion), "ruling", "需要选择认定结论");
  const summary = text(raw.summary, "支持与不采信依据", 500);
  assertThat(summary.length >= 6, "ruling", "认定依据至少填写 6 个字，说明支持与不采信的理由");
  const input = Array.isArray(raw.decisions) ? raw.decisions : [];
  const claimIds = new Set(fact.claims.map((claim) => claim.evidenceId));
  assertThat(input.length === claimIds.size, "ruling", "需要对该事实下的每一条材料逐项认定");
  const decisions = [];
  const seen = new Set();
  for (const item of input) {
    const evidenceId = item?.evidenceId;
    assertThat(claimIds.has(evidenceId) && !seen.has(evidenceId), "ruling", "认定引用了不属于该争议事实的材料");
    seen.add(evidenceId);
    assertThat(["support", "reject"].includes(item.decision), "ruling", "认定决定只能是采信或不采信");
    decisions.push({ evidenceId, decision: item.decision });
  }
  if (raw.conclusion === "confirmed") {
    const rejected = new Set(decisions.filter((item) => item.decision === "reject").map((item) => item.evidenceId));
    const effective = fact.claims.filter((claim) => !rejected.has(claim.evidenceId));
    const acceptedKeys = [...new Set(effective.map((claim) => claim.key))];
    assertThat(acceptedKeys.length === 1, "ruling", "整体确认只能保留一个事实取值，矛盾取值必须逐项不采信");
    const acceptedLineages = new Set(effective.filter((claim) => claim.key === acceptedKeys[0]).map((claim) => claim.lineageKey));
    assertThat(acceptedLineages.size >= 2, "ruling", "整体确认需要至少两个相互独立的来源谱系；同一原记录的摘写副本不算独立来源");
  }
  if (raw.conclusion === "partial") {
    assertThat(decisions.some((item) => item.decision === "support"), "ruling", "部分确认至少需要采信一项材料");
  }
  return { fact, conclusion: raw.conclusion, summary, decisions };
}

export function prepareFactReview(record, raw) {
  const analysis = analyzeDisputes(record);
  const factId = text(raw.factId, "复核事实编号", 30);
  assertThat(analysis.facts.some((fact) => fact.id === factId), "fact", "找不到对应的争议事实", 404);
  const summary = text(raw.summary, "复核意见", 300);
  assertThat(summary.length >= 4, "fact-review", "复核意见至少填写 4 个字");
  return { factId, summary };
}
