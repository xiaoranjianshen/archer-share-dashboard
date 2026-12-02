"use strict";

const byId = id => document.getElementById(id);
const accountFields = {
  balance: "balance",
  available: "available",
  margin: "margin",
  daily_pnl: "daily-pnl",
  cumulative_pnl: "cumulative-pnl",
  float_profit: "float-profit",
};
const pnlFields = new Set(["daily_pnl", "cumulative_pnl", "float_profit"]);
// Product labels from the archived futures universe and Hongyuan contract metadata.
const productNames = {
  SHFE: {
    AD: "铝合金", AG: "沪银", AL: "沪铝", AO: "氧化铝", AU: "沪金", BR: "丁二烯橡胶",
    BU: "石油沥青", CU: "沪铜", FU: "燃料油", HC: "热轧卷板", NI: "沪镍", OP: "胶版印刷纸",
    PB: "沪铅", RB: "螺纹钢", RU: "天然橡胶", SN: "沪锡", SP: "纸浆", SS: "不锈钢",
    WR: "线材", ZN: "沪锌",
  },
  DCE: {
    A: "豆一", B: "豆二", BB: "胶合板", BZ: "纯苯", C: "玉米", CS: "玉米淀粉", EB: "苯乙烯",
    EG: "乙二醇", FB: "纤维板", I: "铁矿石", J: "焦炭", JD: "鸡蛋", JM: "焦煤", L: "聚乙烯",
    LG: "原木", LH: "生猪", M: "豆粕", P: "棕榈油", PG: "液化石油气", PP: "聚丙烯",
    RR: "粳米", V: "聚氯乙烯", Y: "豆油",
  },
  CZCE: {
    AP: "苹果", CF: "棉花", CJ: "红枣", CY: "棉纱", FG: "玻璃", JR: "粳稻", MA: "甲醇",
    OI: "菜籽油", PF: "短纤", PK: "花生仁", PL: "丙烯", PM: "普通小麦", PR: "瓶片",
    PX: "对二甲苯", RI: "早籼稻", RM: "菜籽粕", RS: "油菜籽", SA: "纯碱", SF: "硅铁",
    SH: "烧碱", SM: "锰硅", SR: "白糖", TA: "精对苯二甲酸", UR: "尿素",
    WH: "强筋小麦", ZC: "动力煤",
  },
  GFEX: {LC: "碳酸锂", PD: "钯", PS: "多晶硅", PT: "铂", SI: "工业硅"},
  INE: {BC: "国际铜", EC: "集运指数（欧线）", LU: "低硫燃料油", NR: "20号胶", SC: "原油"},
  CFFEX: {
    IC: "中证500股指", IF: "沪深300股指", IH: "上证50股指", IM: "中证1000股指",
    T: "10年期国债", TF: "5年期国债", TL: "30年期国债", TS: "2年期国债",
  },
};
const money = new Intl.NumberFormat("zh-CN", {minimumFractionDigits: 2, maximumFractionDigits: 2});
const prices = new Intl.NumberFormat("zh-CN", {maximumFractionDigits: 8});
const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const statusElement = byId("status");
const refreshButton = byId("refresh");
const storageKey = "archer-holdings-view-key";
const validKey = /^[A-Za-z0-9_-]{43}$/;
let loading = false;
let hasSnapshot = false;

function readKey() {
  // Some in-app browsers pass the share code as a query or encode the hash in the path.
  const encodedPath = /^\/%23([A-Za-z0-9_-]{43})$/.exec(window.location.pathname)?.[1];
  const fromLink = window.location.hash.slice(1) ||
    new URLSearchParams(window.location.search).get("view") || encodedPath;
  if (fromLink) {
    if (!validKey.test(fromLink)) return null;
    try {
      window.sessionStorage.setItem(storageKey, fromLink);
    } catch {
      // The original share link also works with browser storage disabled.
    }
    return fromLink;
  }
  try {
    const saved = window.sessionStorage.getItem(storageKey);
    return validKey.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

function updateTime(element, value) {
  const at = new Date(value || NaN);
  if (Number.isNaN(at.getTime())) {
    element.removeAttribute("datetime");
    element.textContent = "待核";
    return;
  }
  element.dateTime = at.toISOString();
  element.textContent = timestamp.format(at);
}

function showNumber(element, value, formatter, signed = false) {
  if (!Number.isFinite(value)) {
    element.textContent = "—";
    delete element.dataset.sign;
    return;
  }
  element.textContent = (signed && value > 0 ? "+" : "") + formatter.format(value);
  if (signed) {
    element.dataset.sign = value > 0 ? "profit" : value < 0 ? "loss" : "flat";
  }
}

function showStatus(label, tone) {
  statusElement.textContent = label;
  statusElement.dataset.tone = tone;
}

function addCell(row, tag, label) {
  const cell = document.createElement(tag);
  row.append(cell);
  if (label) cell.dataset.label = label;
  return cell;
}

function positionRow(position) {
  const row = document.createElement("tr");
  row.setAttribute("role", "row");
  const contract = addCell(row, "th");
  contract.scope = "row";
  const code = position.contract;
  const match = /^([A-Z]+)\d{3,4}\.([A-Z]+)$/.exec(code.toUpperCase());
  const name = match && productNames[match[2]]?.[match[1]];
  contract.textContent = name || code;
  if (name) {
    const label = document.createElement("span");
    label.className = "contract-code";
    label.textContent = code;
    contract.append(label);
  }

  const size = addCell(row, "td", "方向 / 手数");
  const direction = document.createElement("span");
  direction.className = "direction";
  direction.textContent = position.side;
  size.append(direction, document.createTextNode(` ${position.volume} 手`));

  const average = addCell(row, "td", "开仓均价");
  showNumber(average, position.open_price, prices);

  const latest = addCell(row, "td", "最新价");
  const price = document.createElement("span");
  showNumber(price, position.latest_price, prices);
  latest.append(price);
  if (position.quote_at && Number.isFinite(position.latest_price)) {
    const quoteTime = document.createElement("time");
    quoteTime.className = "quote-time";
    updateTime(quoteTime, position.quote_at);
    latest.append(quoteTime);
  }

  const pnl = addCell(row, "td", "浮动盈亏");
  showNumber(pnl, position.float_profit, money, true);
  return row;
}

function render(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.positions)) throw new Error("Invalid snapshot");
  hasSnapshot = Boolean(snapshot.as_of);
  updateTime(byId("snapshot-time"), snapshot.as_of);
  byId("trading-day").textContent = snapshot.trading_day ? ` · 交易日 ${snapshot.trading_day}` : "";
  if (snapshot.live === true) {
    showStatus("已同步", "current");
  } else {
    showStatus(hasSnapshot ? "上次快照" : "等待快照", "pending");
  }
  byId("positions-title").textContent = hasSnapshot && !snapshot.live ? "上次持仓" : "当前持仓";

  for (const [field, id] of Object.entries(accountFields)) {
    showNumber(byId(id), snapshot[field], money, pnlFields.has(field));
  }

  const rows = snapshot.positions;
  byId("position-rows").replaceChildren(...rows.map(positionRow));
  byId("position-table").hidden = !rows.length;
  byId("positions-count").textContent = rows.length ? `${rows.length} 条持仓` : "";
  const message = byId("positions-message");
  message.hidden = rows.length > 0;
  message.textContent = hasSnapshot ? "这次快照为空仓" : "等待持仓数据";
}

async function refresh() {
  if (loading) return;
  const key = readKey();
  if (!key) {
    render({positions: []});
    showStatus("请使用分享链接打开", "pending");
    byId("positions-message").textContent = "请使用分享链接打开";
    return;
  }
  loading = true;
  refreshButton.disabled = true;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = window.archerSnapshotReader ? await window.archerSnapshotReader(key, controller.signal) :
      await fetch("./api/snapshot", {
      cache: "no-store",
      headers: {Authorization: `Bearer ${key}`},
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      render({positions: []});
      showStatus("请使用分享链接打开", "pending");
      byId("positions-message").textContent = "请使用分享链接打开";
      return;
    }
    if (!response.ok) throw new Error(`Snapshot HTTP ${response.status}`);
    render(await response.json());
  } catch {
    showStatus(hasSnapshot ? "更新中断 · 上次快照" : "暂时无法同步", "pending");
    if (hasSnapshot) {
      byId("positions-title").textContent = "上次持仓";
    } else {
      byId("positions-message").textContent = "暂时无法读取持仓";
    }
  } finally {
    window.clearTimeout(timeout);
    refreshButton.disabled = false;
    loading = false;
  }
}

refreshButton.addEventListener("click", refresh);
window.addEventListener("hashchange", refresh);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
refresh();
window.setInterval(refresh, window.archerRefreshInterval || 30_000);
