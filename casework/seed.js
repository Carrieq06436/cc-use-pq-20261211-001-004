import { apply } from "./workflow.js";
import { fresh } from "./state.js";

/*
 * 合成演练种子数据（全部为虚构值）：
 *  C0001 雾松岭北线同一处步道风险——巡护记录主张现场时点 08:10，
 *        救援交接记录记载 08:40（接警交接时点），两份目击摘写转述同一份
 *        目击原记录（共享谱系，不构成第二、第三个独立来源）。
 *  C0002 石门坳转述案卷——只有一份目击原记录与两份换写摘写，
 *        材料条数不少，但独立来源谱系只有一个，用于对照。
 * 办理员补入独立核对材料并逐项认定后，C0001 才能进入属实确认与双项责任；
 * C0002 在仅转述状态下始终不能被整件确认。
 */

const WIT_MA_BODY =
  "【目击原记录 WIT-MA-ORIG-01｜合成】2026-12-11 08:10（分钟490），虚构目击者林屿在雾松岭北线1.2公里木质栈道入口，看到下坡侧步道边缘新塌出约两步宽的踏痕，碎石松动，现场没有警示标志；目击者在步道内侧，无人受伤。本条为当时所见的原话登记，之后的摘写均转述自本条。";
const WIT_MA_COPY_1 =
  "【目击摘要 WIT-MA-SUM-01，转述 WIT-MA-ORIG-01｜合成】压缩摘写：目击者称上午八点十分前后，雾松岭北线栈道口边缘出现塌陷踏痕与松动碎石，未见警示。时间与事实均出自同一份原记录，不是新的目击。";
const WIT_MA_COPY_2 =
  "【目击摘要 WIT-MA-SUM-02，转述 WIT-MA-ORIG-01｜合成】另一份换写：雾松岭北线1.2公里处步道外侧有新踩踏塌陷，时间约08:10。本摘要由原记录改写，不增加独立来源。";
const PATROL_BODY =
  "【巡护记录 P-FIELD-MA-01｜合成】巡护员周岭于08:10（分钟490）巡至雾松岭北线1.2公里，核对到步道边缘塌痕与松动碎石，位置和形态与目击原记录一致，并登记现场发现时点为08:10。本记录为巡护岗位独立形成。";
const RESCUE_HANDOVER_BODY =
  "【救援交接记录 R-HANDOVER-MA-01｜合成】救援班组08:40（分钟520）收到雾松岭北线步道风险的协同交接，交接单记载“现场时点08:40”。该时间是接警与到场交接时间；交接时塌痕已经存在，记录未重新描述发现时刻。";
const WIT_MB_ORIG =
  "【目击原记录 WIT-MB-ORIG-01｜合成】2026-12-11 08:20（分钟500），虚构目击者沈禾在石门坳南段边坡看到小块落石与新踩踏痕迹，半幅步道受影响，无人员受伤。此为唯一原始目击登记。";
const WIT_MB_COPY_1 =
  "【目击摘要 WIT-MB-SUM-01，转述 WIT-MB-ORIG-01｜合成】石门坳南段边坡落石、步道半幅受影响，时间约08:20；系原记录摘写。";
const WIT_MB_COPY_2 =
  "【目击摘要 WIT-MB-SUM-02，转述 WIT-MB-ORIG-01｜合成】据同一份石门坳目击原记录改写：南段有落石和踩踏痕，约八点二十。摘写不是独立观察。";

const MA_OBS = "OBS-MA-NORTH-20261211";
const MA_WIT_LINE = "LINE-WIT-MA-ORIG-01";
const MA_PATROL_LINE = "LINE-PATROL-MA-01";
const MA_RESCUE_LINE = "LINE-RESCUE-HANDOVER-MA-01";
const MB_OBS = "OBS-MB-SOUTH-20261211";
const MB_WIT_LINE = "LINE-WIT-MB-ORIG-01";

function factsMa() {
  return [
    { id: "scene-time", title: "现场时点", kind: "time", material: true },
    { id: "hazard-state", title: "风险状态", kind: "state", material: true },
  ];
}
function timeClaim(value, display) {
  return [{ fact: "scene-time", value, display }, { fact: "hazard-state", value: "damaged", display: "步道塌痕/落石风险" }];
}
function observeMa() {
  return {
    action: "observe",
    actor: "ranger",
    minute: 492,
    source: "synthetic-patrol",
    point: "M-A",
    observed: 490,
    summary: "雾松岭北线步道边缘塌痕风险，目击与巡护时点需核对",
    facts: factsMa(),
    evidence: {
      name: "雾松岭北线目击原记录",
      kind: "witness-note",
      body: WIT_MA_BODY,
      ref: "WIT-MA-ORIG-01",
      lineageKey: MA_WIT_LINE,
      obsKey: MA_OBS,
      claims: timeClaim(490, "08:10"),
    },
  };
}
function evidenceStep(minute, actor, payload) {
  return { action: "evidence", actor, minute, id: "C0001", ...payload };
}

/* 顺序即办理顺序；revision 由序号决定（每次 apply 恰好递增一版）。 */
export function seedPlan() {
  return [
    observeMa(),
    evidenceStep(494, "ranger", {
      evidence: {
        name: "目击摘要·北线踏痕（摘写一）",
        kind: "witness-note",
        body: WIT_MA_COPY_1,
        ref: "WIT-MA-SUM-01",
        lineageKey: MA_WIT_LINE,
        originRef: "WIT-MA-ORIG-01",
        obsKey: MA_OBS,
        claims: timeClaim(490, "08:10"),
      },
    }),
    evidenceStep(496, "ranger", {
      evidence: {
        name: "目击摘要·北线风险（摘写二）",
        kind: "witness-note",
        body: WIT_MA_COPY_2,
        ref: "WIT-MA-SUM-02",
        lineageKey: MA_WIT_LINE,
        originRef: "WIT-MA-ORIG-01",
        obsKey: MA_OBS,
        claims: timeClaim(490, "08:10"),
      },
    }),
    evidenceStep(498, "ranger", {
      evidence: {
        name: "雾松岭北线巡护记录",
        kind: "field-note",
        body: PATROL_BODY,
        ref: "P-FIELD-MA-01",
        lineageKey: MA_PATROL_LINE,
        obsKey: MA_OBS,
        claims: timeClaim(490, "08:10"),
      },
    }),
    evidenceStep(500, "rescue", {
      evidence: {
        name: "雾松岭救援交接记录",
        kind: "rescue-record",
        body: RESCUE_HANDOVER_BODY,
        ref: "R-HANDOVER-MA-01",
        lineageKey: MA_RESCUE_LINE,
        obsKey: MA_OBS,
        claims: [{ fact: "scene-time", value: 520, display: "08:40" }],
      },
    }),
    {
      action: "observe",
      actor: "ranger",
      minute: 502,
      source: "synthetic-witness-relay",
      point: "M-B",
      observed: 500,
      summary: "石门坳南段落石线索，目前只有同一份目击原记录的摘写",
      facts: [
        { id: "scene-time", title: "现场时点", kind: "time", material: true },
        { id: "hazard-state", title: "风险状态", kind: "state", material: true },
      ],
      evidence: {
        name: "石门坳南段目击原记录",
        kind: "witness-note",
        body: WIT_MB_ORIG,
        ref: "WIT-MB-ORIG-01",
        lineageKey: MB_WIT_LINE,
        obsKey: MB_OBS,
        claims: [{ fact: "scene-time", value: 500, display: "08:20" }, { fact: "hazard-state", value: "rockfall", display: "边坡落石" }],
      },
    },
    {
      action: "evidence",
      actor: "ranger",
      minute: 504,
      id: "C0002",
      evidence: {
        name: "石门坳目击摘要（摘写一）",
        kind: "witness-note",
        body: WIT_MB_COPY_1,
        ref: "WIT-MB-SUM-01",
        lineageKey: MB_WIT_LINE,
        originRef: "WIT-MB-ORIG-01",
        obsKey: MB_OBS,
        claims: [{ fact: "scene-time", value: 500, display: "08:20" }, { fact: "hazard-state", value: "rockfall", display: "边坡落石" }],
      },
    },
    {
      action: "evidence",
      actor: "ranger",
      minute: 506,
      id: "C0002",
      evidence: {
        name: "石门坳目击摘要（摘写二）",
        kind: "witness-note",
        body: WIT_MB_COPY_2,
        ref: "WIT-MB-SUM-02",
        lineageKey: MB_WIT_LINE,
        originRef: "WIT-MB-ORIG-01",
        obsKey: MB_OBS,
        claims: [{ fact: "scene-time", value: 500, display: "08:20" }, { fact: "hazard-state", value: "rockfall", display: "边坡落石" }],
      },
    },
  ];
}

export function buildSeededState() {
  let state = fresh();
  seedPlan().forEach((raw, index) => {
    const result = apply(state, { revision: index, minute: state.minute, ...raw });
    state = result.state;
  });
  return state;
}

/* 经账本操作号逐条落库，保证快照、回执与正常办理完全一致。 */
export function seedLedger(store) {
  if (store.current().revision !== 0) return { seeded: false, revision: store.current().revision };
  seedPlan().forEach((raw, index) => {
    store.accept("seed-demo-" + String(index + 1).padStart(4, "0") + "-" + raw.action, { revision: index, ...raw });
  });
  return { seeded: true, revision: store.current().revision };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { resolve } = await import("node:path");
  const { openLedger } = await import("./ledger.js");
  const database = resolve(process.env.MOUNTAIN_DB ?? "var/mountain.sqlite");
  const { mkdir } = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  await mkdir(dirname(database), { recursive: true });
  const store = openLedger(database);
  try {
    console.log(JSON.stringify(seedLedger(store)));
  } finally {
    store.close();
  }
}
