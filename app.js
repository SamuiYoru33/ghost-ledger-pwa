// GhostLedger PWA v8 — Local-First Personal Expense & Multi-Channel Bill App
// Hardened: Integer-cent math, atomic persistence + IDB mirror, strict backup validation,
// isolated demo sandbox, 100% XSS-free DOM construction, idempotent deduplication, and refund netting.

const STORAGE_KEY = 'ghost_ledger_pwa_v1_state';
const PRE_RESTORE_SNAPSHOT_KEY = 'ghost_ledger_pwa_pre_restore_v1';
const CORRUPT_RESCUE_KEY = 'ghost_ledger_pwa_corrupt_rescue_v1';
const VOICE_NOTICE_ACK_KEY = 'ghost_ledger_pwa_voice_ack_v1';
const SCHEMA_VERSION = 2;
const TAB_INSTANCE_ID = 'tab_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024;
const MAX_UNZIP_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_PDF_PAGES = 200;

const FEELINGS = [
  { id: 'neutral',   label: '客观记录',   color: 'var(--text-sub)',        bg: 'var(--bg-subtle)' },
  { id: 'essential', label: '日常刚需',   color: 'var(--accent-lavender)', bg: 'var(--accent-lavender-soft)' },
  { id: 'happy',     label: '买到快乐',   color: 'var(--accent-sage)',     bg: 'var(--accent-sage-soft)' },
  { id: 'treat',     label: '哄自己开心', color: 'var(--accent-amber)',    bg: 'var(--accent-amber-soft)' }
];

const ALL_CATEGORIES = [
  '餐饮美食', '咖啡茶饮', '超市便利', '汽车出行', '网购服饰',
  '休闲娱乐', '社交人情', '医疗健康', '居家通讯', '借贷分期', '其他'
];

const LEGACY_CATEGORY_MAP = {
  '餐饮': '餐饮美食',
  '咖啡': '咖啡茶饮',
  '超市': '超市便利',
  '通勤': '汽车出行',
  '购物': '网购服饰',
  '娱乐': '休闲娱乐'
};

function normalizeCategory(cat) {
  if (!cat) return '其他';
  if (LEGACY_CATEGORY_MAP[cat]) return LEGACY_CATEGORY_MAP[cat];
  return ALL_CATEGORIES.includes(cat) ? cat : '其他';
}

const GHOST_THEMES = [
  { id: 'auto',      label: '自动（随系统日期）' },
  { id: 'christmas', label: '🎄 圣诞飘雪帽' },
  { id: 'newyear',   label: '🏮 新年摇灯笼' },
  { id: 'halloween', label: '🎃 万圣暖南瓜' },
  { id: 'payday',    label: '👑 发薪日皇冠' },
  { id: 'latenight', label: '🌙 深夜 zZz' },
  { id: 'hat_smile', label: '✨ 开心小尖帽' },
  { id: 'coffee',    label: '☕ 冰美式打工' }
];

const POKE_LINES = {
  christmas: ['下雪啦，留点圣诞礼物预算 🎄', '帽子上的绒球暖呼呼的', '年末辛苦啦 ✨'],
  newyear:   ['灯笼一晃，财运就来 🏮', '新年也一起稳稳存钱', '红围巾超显白'],
  halloween: ['不给糖就…帮你省钱 🎃', '幽灵本命节快乐', '今晚别熬夜剁手'],
  payday:    ['发薪日快乐！今天你是大王 👑', '存钱罐已经先帮你锁好啦', '辛苦一个月啦 ✨'],
  latenight: ['太晚啦，别刷购物软件了 🌙', '早点睡，明天还要早八', 'zZz… 熬夜容易手滑哦'],
  hat_smile: ['今天花得很值呀 ✨', '快乐无价，状态很好', '继续保持节奏'],
  coffee:    ['今天也辛苦啦 ☕', '这杯算续命', '稳稳当当的一天']
};

// ==================== SAFE DOM & SVG HELPERS (ZERO innerHTML) ====================
function clearChildren(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k === 'style') node.setAttribute('style', v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'checked') node.checked = Boolean(v);
      else if (k === 'selected') node.selected = Boolean(v);
      else if (k === 'disabled') node.disabled = Boolean(v);
      else if (k === 'value') node.value = String(v);
      else node.setAttribute(k, String(v));
    }
  }
  const append = (ch) => {
    if (ch === null || ch === undefined || ch === false) return;
    if (Array.isArray(ch)) ch.forEach(append);
    else if (ch instanceof Node) node.appendChild(ch);
    else node.appendChild(document.createTextNode(String(ch)));
  };
  children.forEach(append);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
  }
  children.forEach(ch => {
    if (!ch) return;
    if (Array.isArray(ch)) ch.forEach(c => c && node.appendChild(c));
    else if (ch instanceof Node) node.appendChild(ch);
    else node.appendChild(document.createTextNode(String(ch)));
  });
  return node;
}

// ==================== STRICT INTEGER CENTS & CALENDAR UTILITIES ====================
const MAX_SAFE_CENTS = 99999999999; // 999,999,999.99 CNY

function parseDecimalToCentsStrict(rawInput, allowNegative = true) {
  if (typeof rawInput === 'number') {
    if (!Number.isFinite(rawInput)) return { cents: null, error: 'non_finite' };
    // Convert via fixed string representation to avoid binary float multiplication drift
    const fixed = rawInput.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    return parseDecimalToCentsStrict(fixed, allowNegative);
  }
  if (typeof rawInput !== 'string') return { cents: null, error: 'type' };
  let s = rawInput.trim().replace(/^[¥￥]\s*/, '').replace(/\s*[¥￥]$/, '').trim();
  if (!s) return { cents: null, error: 'empty' };

  let sign = 1;
  if (s.startsWith('+')) s = s.slice(1).trim();
  else if (s.startsWith('-')) {
    if (!allowNegative) return { cents: null, error: 'negative' };
    sign = -1;
    s = s.slice(1).trim();
  }
  s = s.replace(/^[¥￥]\s*/, '');

  // Check valid comma grouping if commas exist
  if (s.includes(',')) {
    const [intPart, decPart] = s.split('.');
    if (!/^\d{1,3}(,\d{3})+$/.test(intPart) || (decPart !== undefined && !/^\d+$/.test(decPart))) {
      return { cents: null, error: 'bad_commas' };
    }
    s = s.replace(/,/g, '');
  }

  const m = s.match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) return { cents: null, error: 'syntax' };
  const intStr = m[1];
  const decStr = m[2] || '';
  if (decStr.length > 2) {
    // Allow trailing zeros beyond 2 decimals (e.g. "12.300"), reject non-zero 3rd+ decimal (e.g. "12.345")
    if (!/^0+$/.test(decStr.slice(2))) {
      return { cents: null, ambiguous: true, error: 'too_many_decimals' };
    }
  }
  const d2 = (decStr + '00').slice(0, 2);
  const whole = Number(intStr);
  const frac = Number(d2);
  if (!Number.isSafeInteger(whole) || whole > Math.floor(MAX_SAFE_CENTS / 100)) {
    return { cents: null, error: 'overflow' };
  }
  const total = sign * (whole * 100 + frac);
  return { cents: total, ambiguous: false, error: null };
}

function toCents(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(Number(val.toFixed(2)) * 100);
  }
  const p = parseDecimalToCentsStrict(String(val ?? ''));
  return p.cents !== null ? p.cents : fallback;
}

function txCents(t) {
  if (!t) return 0;
  if (typeof t.amountCents === 'number' && Number.isSafeInteger(t.amountCents)) return t.amountCents;
  return toCents(t.amount, 0);
}

function centsToYuan(cents) {
  return Number((cents / 100).toFixed(2));
}

function formatMoney(cents, opts = {}) {
  const { showPlus = false, trimZeroCents = false } = opts;
  const c = Math.round(Number(cents || 0));
  const neg = c < 0;
  const abs = Math.abs(c);
  const yuan = Math.floor(abs / 100);
  const rem = abs % 100;
  const yuanStr = yuan.toLocaleString('zh-CN');
  const decStr = trimZeroCents && rem === 0 ? '' : '.' + String(rem).padStart(2, '0');
  const prefix = neg ? '-¥' : (showPlus && c > 0 ? '+¥' : '¥');
  return prefix + yuanStr + decStr;
}

function daysInMonth(year, month1Based) {
  return new Date(year, month1Based, 0).getDate();
}

function getTodayISO() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getNowLocalISO() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function shiftDaysISO(delta) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + delta);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeBillDateTime(raw) {
  if (raw === null || raw === undefined) return null;
  let s = parseExcelDateIfSerial(String(raw)).trim();
  if (!s) return null;
  s = s.replace(/[年月\.\/]/g, '-').replace(/日/g, ' ').replace(/\s+/g, ' ').trim();

  // Support compact YYYYMMDD
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  let y, m, d, hh = null, mm = null, ss = null;
  if (compact) {
    y = Number(compact[1]); m = Number(compact[2]); d = Number(compact[3]);
    if (compact[4] !== undefined) { hh = Number(compact[4]); mm = Number(compact[5]); ss = compact[6] ? Number(compact[6]) : null; }
  } else {
    const std = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!std) return null;
    y = Number(std[1]); m = Number(std[2]); d = Number(std[3]);
    if (std[4] !== undefined) { hh = Number(std[4]); mm = Number(std[5]); ss = std[6] ? Number(std[6]) : null; }
  }

  if (y < 1970 || y > 2100 || m < 1 || m > 12) return null;
  const maxD = daysInMonth(y, m);
  if (d < 1 || d > maxD) return null;
  if (hh !== null && (hh < 0 || hh > 23 || mm < 0 || mm > 59 || (ss !== null && (ss < 0 || ss > 59)))) return null;

  const pad = n => String(n).padStart(2, '0');
  const dateOnly = `${y}-${pad(m)}-${pad(d)}`;
  const hasTime = hh !== null;
  const timePart = hasTime ? (ss !== null ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(hh)}:${pad(mm)}`) : '';
  return {
    dateOnly,
    hasTime,
    normalized: hasTime ? `${dateOnly} ${timePart.slice(0, 5)}` : dateOnly,
    fullPrecision: hasTime ? `${dateOnly} ${timePart}` : dateOnly
  };
}

function diffCalendarDays(fromISO, toISO) {
  const a = (fromISO || '').slice(0, 10).split('-').map(Number);
  const b = (toISO || '').slice(0, 10).split('-').map(Number);
  if (a.length !== 3 || b.length !== 3) return 0;
  const utcA = Date.UTC(a[0], a[1] - 1, a[2]);
  const utcB = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((utcB - utcA) / 86400000);
}

function computePaydayDistance(nowDate, paydayNum) {
  const p = Math.min(31, Math.max(1, Number(paydayNum || 15)));
  const y = nowDate.getFullYear();
  const m1 = nowDate.getMonth() + 1;
  const todayDay = nowDate.getDate();
  const thisMonthPayday = Math.min(p, daysInMonth(y, m1));

  const todayUTC = Date.UTC(y, m1 - 1, todayDay);
  if (todayDay === thisMonthPayday) {
    const ny = m1 === 12 ? y + 1 : y;
    const nm = m1 === 12 ? 1 : m1 + 1;
    const nextPayday = Math.min(p, daysInMonth(ny, nm));
    const cycleDays = Math.round((Date.UTC(ny, nm - 1, nextPayday) - todayUTC) / 86400000);
    return { daysToPayday: 0, isPaydayToday: true, safeDivisorDays: Math.max(1, cycleDays) };
  }
  if (todayDay < thisMonthPayday) {
    const diff = thisMonthPayday - todayDay;
    return { daysToPayday: diff, isPaydayToday: false, safeDivisorDays: diff };
  }
  const ny = m1 === 12 ? y + 1 : y;
  const nm = m1 === 12 ? 1 : m1 + 1;
  const nextPayday = Math.min(p, daysInMonth(ny, nm));
  const diff = Math.round((Date.UTC(ny, nm - 1, nextPayday) - todayUTC) / 86400000);
  return { daysToPayday: diff, isPaydayToday: false, safeDivisorDays: Math.max(1, diff) };
}

function computeDueDayDistance(nowDate, dueDayNum) {
  const d = Math.min(31, Math.max(1, Number(dueDayNum || 1)));
  const y = nowDate.getFullYear();
  const m1 = nowDate.getMonth() + 1;
  const todayDay = nowDate.getDate();
  const thisMonthDue = Math.min(d, daysInMonth(y, m1));
  if (todayDay <= thisMonthDue) return thisMonthDue - todayDay;
  const ny = m1 === 12 ? y + 1 : y;
  const nm = m1 === 12 ? 1 : m1 + 1;
  const nextDue = Math.min(d, daysInMonth(ny, nm));
  return Math.round((Date.UTC(ny, nm - 1, nextDue) - Date.UTC(y, m1 - 1, todayDay)) / 86400000);
}

// ==================== INITIAL STATE & MIGRATION ====================
function createFreshState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    rev: 0,
    writerTab: TAB_INSTANCE_ID,
    onboarded: false,
    budgetConfigured: true,
    theme: 'light',
    ghostOverride: 'auto',
    baselineIncome: 12000,
    baselineIncomeCents: 1200000,
    savingsGoal: 2000,
    savingsGoalCents: 200000,
    payday: 15,
    guardThreshold: 150,
    guardThresholdCents: 15000,
    defaultAccountId: 'acc_wx',
    accounts: [
      { id: 'acc_wx',     name: '微信支付', last4: '', type: 'liquid', enabled: true,  archived: false, initialBalance: 0, initialBalanceCents: 0, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
      { id: 'acc_alipay', name: '支付宝',   last4: '', type: 'liquid', enabled: true,  archived: false, initialBalance: 0, initialBalanceCents: 0, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
      { id: 'acc_debit',  name: '储蓄卡',   last4: '', type: 'liquid', enabled: true,  archived: false, initialBalance: 0, initialBalanceCents: 0, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
      { id: 'acc_credit', name: '信用卡',   last4: '', type: 'credit', enabled: false, archived: false, bindNote: '', dueDay: 22, initialDebt: 0, initialDebtCents: 0, reconciledDebtCents: null, reconciledAt: null, verifiedAt: null }
    ],
    fixedBills: [],
    learnedRules: {
      selfCardLast4s: [],
      essentialMerchants: ['盒马', '山姆', '永辉', '沃尔玛', '地铁', '乘车码'],
      guardCategories: []
    },
    transactions: []
  };
}

function createSampleState() {
  const s = createFreshState();
  s.onboarded = true;
  s.budgetConfigured = true;
  s.baselineIncome = 15000; s.baselineIncomeCents = 1500000;
  s.savingsGoal = 3000; s.savingsGoalCents = 300000;
  s.payday = 25;
  s.accounts = [
    { id: 'acc_wx',     name: '微信支付', last4: '', type: 'liquid', enabled: true, archived: false, initialBalance: 1680, initialBalanceCents: 168000, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
    { id: 'acc_debit',  name: '储蓄卡',   last4: '', type: 'liquid', enabled: true, archived: false, initialBalance: 28600, initialBalanceCents: 2860000, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
    { id: 'acc_credit', name: '信用卡',   last4: '', type: 'credit', enabled: true, archived: false, bindNote: '微信默认绑卡', dueDay: 22, initialDebt: 920, initialDebtCents: 92000, reconciledDebtCents: null, reconciledAt: null, verifiedAt: null }
  ];
  s.defaultAccountId = 'acc_credit';
  s.fixedBills = [
    { id: 'f1', name: '房租（含水电预留）', amount: 4200, amountCents: 420000, utilityReserve: 100, utilityReserveCents: 10000, cycle: 'monthly', dueDay: 19, paidThisMonth: false, paidMonths: {} },
    { id: 'f2', name: '视频年费会员', amount: 240, amountCents: 24000, utilityReserve: 0, utilityReserveCents: 0, cycle: 'yearly', dueDay: null, paidThisMonth: false, paidMonths: {} }
  ];
  const today = getTodayISO();
  s.transactions = [
    { id: 't1', kind: 'expense', source: 'manual', date: `${today} 08:42`, merchant: '瑞幸生椰拿铁', amount: 18, amountCents: 1800, category: '咖啡茶饮', accountId: 'acc_credit', feeling: 'essential', reflection: null },
    { id: 't2', kind: 'expense', source: 'manual', date: `${shiftDaysISO(-8)} 21:05`, merchant: '复古卫衣', amount: 268, amountCents: 26800, category: '网购服饰', accountId: 'acc_credit', feeling: 'neutral', reflection: null },
    { id: 't3', kind: 'expense', source: 'manual', date: `${shiftDaysISO(-9)} 19:30`, merchant: '和老友吃潮汕火锅 AA', amount: 156, amountCents: 15600, category: '餐饮美食', accountId: 'acc_credit', feeling: 'happy', reflection: 'worth' }
  ];
  return s;
}

function normalizeStateInPlace(s) {
  if (!s || typeof s !== 'object') return createFreshState();
  s.schemaVersion = SCHEMA_VERSION;
  s.rev = Number.isSafeInteger(s.rev) ? s.rev : 0;
  if (s.budgetConfigured === undefined) s.budgetConfigured = true;

  s.baselineIncomeCents = typeof s.baselineIncomeCents === 'number' && s.baselineIncome === centsToYuan(s.baselineIncomeCents)
    ? s.baselineIncomeCents
    : toCents(s.baselineIncome ?? 12000, 1200000);
  s.baselineIncome = centsToYuan(s.baselineIncomeCents);

  s.savingsGoalCents = typeof s.savingsGoalCents === 'number' && s.savingsGoal === centsToYuan(s.savingsGoalCents)
    ? s.savingsGoalCents
    : toCents(s.savingsGoal ?? 2000, 200000);
  s.savingsGoal = centsToYuan(s.savingsGoalCents);

  s.guardThresholdCents = typeof s.guardThresholdCents === 'number' && s.guardThreshold === centsToYuan(s.guardThresholdCents)
    ? s.guardThresholdCents
    : toCents(s.guardThreshold ?? 150, 15000);
  s.guardThreshold = centsToYuan(s.guardThresholdCents);

  s.payday = Math.min(31, Math.max(1, parseInt(s.payday, 10) || 15));

  if (!Array.isArray(s.accounts) || s.accounts.length === 0) {
    s.accounts = createFreshState().accounts;
  }
  s.accounts.forEach(a => {
    a.archived = Boolean(a.archived);
    if (a.type === 'credit') {
      a.initialDebtCents = typeof a.initialDebtCents === 'number' && a.initialDebt === centsToYuan(a.initialDebtCents)
        ? a.initialDebtCents
        : toCents(a.initialDebt ?? 0, 0);
      a.initialDebt = centsToYuan(a.initialDebtCents);
      if (a.reconciledDebtCents !== undefined && a.reconciledDebtCents !== null) {
        a.reconciledDebtCents = Math.round(a.reconciledDebtCents);
      } else {
        a.reconciledDebtCents = null;
      }
    } else {
      a.type = 'liquid';
      a.initialBalanceCents = typeof a.initialBalanceCents === 'number' && a.initialBalance === centsToYuan(a.initialBalanceCents)
        ? a.initialBalanceCents
        : toCents(a.initialBalance ?? 0, 0);
      a.initialBalance = centsToYuan(a.initialBalanceCents);
      if (a.reconciledBalanceCents !== undefined && a.reconciledBalanceCents !== null) {
        a.reconciledBalanceCents = Math.round(a.reconciledBalanceCents);
      } else {
        a.reconciledBalanceCents = null;
      }
    }
  });

  if (!Array.isArray(s.fixedBills)) s.fixedBills = [];
  s.fixedBills.forEach(b => {
    b.amountCents = typeof b.amountCents === 'number' && b.amount === centsToYuan(b.amountCents)
      ? b.amountCents
      : toCents(b.amount ?? 0, 0);
    b.amount = centsToYuan(b.amountCents);
    b.utilityReserveCents = typeof b.utilityReserveCents === 'number' && b.utilityReserve === centsToYuan(b.utilityReserveCents)
      ? b.utilityReserveCents
      : toCents(b.utilityReserve ?? 0, 0);
    b.utilityReserve = centsToYuan(b.utilityReserveCents);
    if (!b.paidMonths || typeof b.paidMonths !== 'object') b.paidMonths = {};
  });

  if (!s.learnedRules || typeof s.learnedRules !== 'object') {
    s.learnedRules = createFreshState().learnedRules;
  }
  if (!Array.isArray(s.learnedRules.selfCardLast4s)) s.learnedRules.selfCardLast4s = [];
  if (!Array.isArray(s.learnedRules.essentialMerchants)) s.learnedRules.essentialMerchants = ['盒马', '山姆', '永辉', '沃尔玛', '地铁', '乘车码'];
  if (!Array.isArray(s.learnedRules.guardCategories)) s.learnedRules.guardCategories = [];
  s.learnedRules.guardCategories.forEach(g => {
    if (g && g.category) g.category = normalizeCategory(g.category);
  });

  if (!Array.isArray(s.transactions)) s.transactions = [];
  s.transactions.forEach(t => {
    t.amountCents = typeof t.amountCents === 'number' && t.amount === centsToYuan(t.amountCents)
      ? t.amountCents
      : toCents(t.amount ?? 0, 0);
    t.amount = centsToYuan(t.amountCents);
    if (t.kind === 'expense') t.category = normalizeCategory(t.category);
  });

  if (!s.accounts.some(a => a.enabled && !a.archived)) {
    const firstActive = s.accounts.find(a => !a.archived) || s.accounts[0];
    if (firstActive) { firstActive.archived = false; firstActive.enabled = true; }
  }
  const def = s.accounts.find(a => a.id === s.defaultAccountId && a.enabled && !a.archived);
  if (!def) {
    const fallbackAcc = s.accounts.find(a => a.enabled && !a.archived) || s.accounts[0];
    if (fallbackAcc) s.defaultAccountId = fallbackAcc.id;
  }
  return s;
}

// ==================== ATOMIC PERSISTENCE + INDEXEDDB MIRROR ====================
let idbPromise = null;
function openLedgerIDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open('ghost_ledger_idb_v1', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
  return idbPromise;
}

function mirrorStateToIDB(serialized) {
  openLedgerIDB().then(db => {
    if (!db) return;
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(serialized, STORAGE_KEY);
    } catch (e) {}
  });
}

function readStateFromIDB() {
  return openLedgerIDB().then(db => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get(STORAGE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  });
}

let isDemoMode = false;
let realLedgerBackup = null;
let isOnboardingReplay = false;
let storageAlertActive = false;
let lastImportSnapshot = null;
let lastUndoTimer = null;

function setStorageAlert(msg) {
  storageAlertActive = Boolean(msg);
  const banner = document.getElementById('storageAlertBanner');
  const txt = document.getElementById('storageAlertText');
  if (!banner || !txt) return;
  if (msg) {
    txt.textContent = msg;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    setTimeout(() => setStorageAlert('浏览器存储访问受限，当前仅在内存中运行，请及时导出备份。'), 0);
    return createFreshState();
  }
  if (!raw) return createFreshState();
  try {
    const parsed = JSON.parse(raw);
    return normalizeStateInPlace(parsed);
  } catch (err) {
    // Preserve corrupted payload untouched and attempt IDB mirror rescue
    try { localStorage.setItem(CORRUPT_RESCUE_KEY, raw); } catch (e) {}
    setTimeout(async () => {
      setStorageAlert('检测到本地账本数据异常，已保留损坏原件，正在尝试从镜像副本恢复…');
      const idbRaw = await readStateFromIDB();
      if (idbRaw) {
        try {
          const recovered = normalizeStateInPlace(JSON.parse(idbRaw));
          state = recovered;
          saveState();
          setStorageAlert(null);
          renderAll();
          showToast('已从本机安全镜像自动恢复账本 ✓');
          return;
        } catch (e2) {}
      }
      setStorageAlert('本地存储解析失败，原数据已隔离保护，请从 JSON 备份恢复或导出救援副本。');
    }, 0);
    return createFreshState();
  }
}

function saveState(targetState = state) {
  normalizeStateInPlace(targetState);
  // Demo mode is strictly in-memory: NEVER touch real persistent ledger!
  if (isDemoMode) return true;

  try {
    const existingRaw = localStorage.getItem(STORAGE_KEY);
    let diskRev = 0;
    if (existingRaw) {
      try {
        const diskObj = JSON.parse(existingRaw);
        diskRev = Number(diskObj?.rev || 0);
        // Protect against stale background tab clobbering newer tab's writes
        if (
          diskObj &&
          diskObj.writerTab &&
          diskObj.writerTab !== TAB_INSTANCE_ID &&
          diskRev > (targetState.rev || 0) &&
          targetState._strictTabCheck
        ) {
          setStorageAlert('另一个标签页已更新账本，已阻止旧页面覆盖新账。请刷新同步最新账本。');
          return false;
        }
      } catch (e) {}
    }
    targetState.rev = Math.max(diskRev, Number(targetState.rev || 0)) + 1;
    targetState.writerTab = TAB_INSTANCE_ID;
    const payload = JSON.stringify(targetState);
    localStorage.setItem(STORAGE_KEY, payload);
    const verify = localStorage.getItem(STORAGE_KEY);
    if (verify !== payload) throw new Error('Storage verification mismatch');
    mirrorStateToIDB(payload);
    if (storageAlertActive) setStorageAlert(null);
    return true;
  } catch (err) {
    setStorageAlert('本地存储空间已满或写入失败，本次记录未落盘（草稿已保留），请导出救援副本。');
    showToast('未保存：本地存储空间已满，草稿已保留', '导出救援副本', () => exportBackupJSON());
    return false;
  }
}

// Atomic state mutation helper: builds candidate clone, commits to disk first, ONLY updates `state` on success!
function commitMutation(mutatorFn) {
  if (isDemoMode) {
    const nextDemo = structuredClone(state);
    mutatorFn(nextDemo);
    normalizeStateInPlace(nextDemo);
    state = nextDemo;
    return true;
  }
  const candidate = structuredClone(state);
  candidate._strictTabCheck = true;
  mutatorFn(candidate);
  delete candidate._strictTabCheck;
  if (!saveState(candidate)) {
    return false;
  }
  state = candidate;
  return true;
}

window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY && e.newValue && !isDemoMode) {
    try {
      const incoming = normalizeStateInPlace(JSON.parse(e.newValue));
      if (incoming.rev > (state.rev || 0)) {
        state = incoming;
        renderAll();
      }
    } catch (err) {}
  }
});

// ==================== RUNTIME UI STATE ====================
let state = loadState();
let obStep = 1;
let obTempFixed = [];
let obDraft = null;
let currentTab = 'home';
let ledgerFilter = 'all';
let ledgerSearchQuery = '';
let ledgerMonthFilter = '';
let ledgerPageLimit = 120;
let ledgerCollapsed = false;
let reportMode = 'month';
let piePreset = 'month';
let storyIdx = 0;
let draftFeelingOverride = null;
let draftAccountOverrideId = null;
let draftCategoryOverride = null;
let draftAmountOverrideCents = null;
let stagingResult = null;
let stagingShowAllHighlights = false;
let stagingShowAllNormals = false;
let isRecording = false;
let recognition = null;
let pendingGuardPrompt = null;
let skippedReflectionIds = new Set();
let activeModalCancelHandler = null;

function updateDemoBanner() {
  const b = document.getElementById('demoModeBanner');
  if (!b) return;
  b.classList.toggle('hidden', !isDemoMode);
}

function startWithDemoData() {
  if (!isDemoMode) {
    // Reload latest persisted real ledger before entering sandbox so no partial replay edits leak
    let persisted = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) persisted = normalizeStateInPlace(JSON.parse(raw));
    } catch (e) {}
    realLedgerBackup = persisted || structuredClone(state);
  }
  isDemoMode = true;
  isOnboardingReplay = false;
  state = createSampleState();
  stagingResult = null;
  updateDemoBanner();
  renderAll();
  showToast('已进入隔离示例模式（真账完好保留）', '退出示例', () => exitDemoMode());
}

function exitDemoMode() {
  if (!isDemoMode) return;
  isDemoMode = false;
  state = realLedgerBackup ? normalizeStateInPlace(realLedgerBackup) : loadState();
  realLedgerBackup = null;
  stagingResult = null;
  updateDemoBanner();
  renderAll();
  showToast('已退出示例，回到你的真实账本 ✓');
}

function clearTransactionsOnly() {
  const prevRaw = localStorage.getItem(STORAGE_KEY) || JSON.stringify(state);
  const ok = commitMutation(s => {
    s.transactions = [];
    s.accounts.forEach(a => {
      a.initialBalance = 0;
      a.initialBalanceCents = 0;
      a.initialDebt = 0;
      a.initialDebtCents = 0;
      a.reconciledBalanceCents = null;
      a.reconciledDebtCents = null;
      a.reconciledAt = null;
      a.verifiedAt = null;
      a.lastStatementBalance = null;
      a.lastStatementBalanceDate = null;
    });
    s.fixedBills.forEach(b => {
      b.paidThisMonth = false;
      b.paidMonths = {};
    });
  });
  if (!ok) return;
  try { localStorage.setItem(PRE_RESTORE_SNAPSHOT_KEY, prevRaw); } catch (e) {}
  pendingGuardPrompt = null;
  stagingResult = null;
  lastImportSnapshot = null;
  skippedReflectionIds.clear();
  closeModal();
  renderAll();
  showToast('已清空全部流水与余额核对，银行卡与设置均已保留 ✓', '撤销', () => rollbackLastRestore());
}

function clearAllToFresh() {
  if (isDemoMode) {
    exitDemoMode();
    return;
  }
  const txCount = state.transactions.length;
  const accCount = state.accounts.filter(a => !a.archived).length;
  let factoryConfirmArmed = false;

  const factoryBtn = el('button', {
    id: 'confirmFactoryResetBtn',
    type: 'button',
    className: 'btn-ghost',
    style: 'width:100%; color:var(--accent-warm); border-color:var(--accent-warm-soft);',
    onClick: () => {
      if (!factoryConfirmArmed) {
        factoryConfirmArmed = true;
        factoryBtn.textContent = '再点一次确认：彻底清空账户、设置与流水';
        factoryBtn.style.backgroundColor = 'var(--accent-warm-soft)';
        return;
      }
      const fresh = createFreshState();
      if (!saveState(fresh)) return;
      state = fresh;
      obStep = 1; obTempFixed = []; obDraft = null; isOnboardingReplay = false;
      pendingGuardPrompt = null; stagingResult = null; lastImportSnapshot = null;
      skippedReflectionIds.clear();
      closeModal();
      renderAll();
      showToast('已恢复出厂设置，回到全新空白账本');
    }
  }, '彻底恢复出厂设置（清空账户、规则与流水）');

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, '选择要清理的范围'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'subtle-row stack-sm text-xs' },
      el('div', { className: 'font-semibold', style: 'color:var(--text-main);' }, `仅清空账单流水与余额核对（推荐）`),
      el('div', { className: 'text-sub', style: 'line-height:1.55;' },
        `清空当前 ${txCount} 笔消费/转账记录并重置余额核对状态，方便重新导账单或重校；`,
        el('strong', null, `保留你的 ${accCount} 个账户、工资/存钱计划、固定刚需和本地规则`),
        '，且可一键撤销。'
      ),
      el('button', {
        id: 'clearTxOnlyBtn',
        type: 'button',
        className: 'btn-primary btn-tactile',
        style: 'width:100%; margin-top:4px;',
        onClick: clearTransactionsOnly
      }, '仅清空流水（保留银行卡与设置）')
    ),
    el('div', { className: 'stack-sm text-xs', style: 'padding-top:4px;' },
      factoryBtn,
      el('button', { type: 'button', className: 'text-xs text-muted', style: 'padding:6px;', onClick: closeModal }, '取消')
    )
  ]);
}

function createObDraftFromState(src) {
  const rentItem = src.fixedBills.find(b => b.id === 'f_rent' || /房租|房贷/.test(b.name || ''));
  const extras = src.fixedBills.filter(b => b !== rentItem).map(b => structuredClone(b));
  return {
    accounts: structuredClone(src.accounts),
    defaultAccountId: src.defaultAccountId,
    baselineIncome: src.baselineIncome,
    savingsGoal: src.savingsGoal,
    payday: src.payday,
    budgetConfigured: src.onboarded ? src.budgetConfigured !== false : false,
    rentAmt: rentItem ? String(rentItem.amount || 0) : '0',
    utilAmt: rentItem ? String(rentItem.utilityReserve || 0) : '0',
    rentDay: rentItem && rentItem.dueDay ? String(rentItem.dueDay) : '',
    newName: '',
    newAmt: '',
    newCycle: 'monthly'
  };
}

function ensureObDraft() {
  if (!obDraft) {
    const d = createObDraftFromState(state);
    if (!isOnboardingReplay && !state.onboarded && obTempFixed.length === 0) {
      const rentItem = state.fixedBills.find(b => b.id === 'f_rent' || /房租|房贷/.test(b.name || ''));
      obTempFixed = state.fixedBills.filter(b => b !== rentItem).map(b => structuredClone(b));
    }
    obDraft = d;
  }
  return obDraft;
}

function replayOnboarding() {
  if (isDemoMode) exitDemoMode();
  isOnboardingReplay = true;
  obStep = 1;
  const rentItem = state.fixedBills.find(b => b.id === 'f_rent' || /房租|房贷/.test(b.name || ''));
  obTempFixed = state.fixedBills.filter(b => b !== rentItem).map(b => structuredClone(b));
  obDraft = createObDraftFromState(state);
  obDraft.budgetConfigured = true;
  renderAll();
}

function cancelOnboardingReplay() {
  isOnboardingReplay = false;
  obDraft = null;
  obTempFixed = [];
  renderAll();
}

function getAccLabel(acc) {
  if (!acc) return '默认账户';
  const suffix = acc.archived ? '·已归档' : '';
  return (acc.last4 ? `${acc.name}(${acc.last4})` : acc.name) + suffix;
}

// ==================== GHOST SVG (PURE DOM createElementNS — ZERO innerHTML) ====================
function resolveActiveGhostSkin() {
  if (state.ghostOverride && state.ghostOverride !== 'auto') {
    const f = GHOST_THEMES.find(x => x.id === state.ghostOverride);
    return { skin: state.ghostOverride, badge: f ? f.label : '日常装扮' };
  }
  const now = new Date();
  const month = now.getMonth() + 1, day = now.getDate(), hour = now.getHours();
  const clampedPayday = Math.min(Number(state.payday || 15), daysInMonth(now.getFullYear(), month));
  if (day === clampedPayday) return { skin: 'payday', badge: '👑 发薪日限定' };
  if (month === 12 && day >= 15 && day <= 26) return { skin: 'christmas', badge: '🎄 圣诞季限定' };
  if ((month === 1 && day <= 5) || (month === 1 && day >= 25) || (month === 2 && day <= 15)) return { skin: 'newyear', badge: '🏮 新年限定' };
  if ((month === 10 && day >= 25) || (month === 11 && day <= 2)) return { skin: 'halloween', badge: '🎃 万圣节限定' };
  if (hour >= 23 || hour < 5) return { skin: 'latenight', badge: '🌙 深夜熬夜模式' };
  return { skin: 'hat_smile', badge: '✨ 开心小尖帽' };
}

function createGhostSVGElement(skin = 'christmas', size = 132) {
  const bgParticles = [];
  const accessory = [];
  let eyes = null;
  let mouth = null;

  if (skin === 'christmas') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 40Q31 35.5 35 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M45 40Q49 35.5 53 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.5 47.5Q40 51.2 43.5 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    accessory.push(svgEl('g', { class: 'pom-wiggle' },
      svgEl('path', { d: 'M24 23C29 9 44 6 55 15L59 22L24 23Z', fill: '#C45C5C', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linejoin': 'round' }),
      svgEl('rect', { x: '22', y: '20', width: '35', height: '6.2', rx: '3.1', fill: '#FFFFFF', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8' }),
      svgEl('circle', { cx: '59.5', cy: '22', r: '3.8', fill: '#FFFFFF', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' })
    ));
    bgParticles.push(
      svgEl('circle', { class: 'snow-1', cx: '14', cy: '18', r: '2', fill: 'var(--accent-lavender)', opacity: '0.7' }),
      svgEl('circle', { class: 'snow-2', cx: '68', cy: '14', r: '1.8', fill: 'var(--accent-sage)', opacity: '0.75' }),
      svgEl('circle', { class: 'snow-3', cx: '20', cy: '36', r: '1.5', fill: 'var(--accent-lavender)', opacity: '0.6' })
    );
  } else if (skin === 'newyear') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 40Q31 35.5 35 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M45 40Q49 35.5 53 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.5 47.5Q40 51.2 43.5 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    accessory.push(
      svgEl('path', { d: 'M19.5 51Q40 56 60.5 51V56.5Q40 61.5 19.5 56.5Z', fill: '#C85A53', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6' }),
      svgEl('path', { d: 'M48 54L52 65L46 65L43 55Z', fill: '#C85A53', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5' }),
      svgEl('g', { class: 'lantern-sway' },
        svgEl('line', { x1: '66', y1: '22', x2: '66', y2: '27', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5' }),
        svgEl('ellipse', { cx: '66', cy: '34', rx: '5.8', ry: '6.8', fill: '#C85A53', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5' }),
        svgEl('line', { x1: '66', y1: '41', x2: '66', y2: '46', stroke: '#D4A962', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      )
    );
    bgParticles.push(svgEl('path', { class: 'glow-pulse', d: 'M15 24L16.2 27L19 28L16.2 29L15 32L13.8 29L11 28L13.8 27Z', fill: '#D4A962' }));
  } else if (skin === 'halloween') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('circle', { cx: '31', cy: '39.5', r: '2.2', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '49', cy: '39.5', r: '2.2', fill: 'var(--ghost-stroke)' })
    );
    mouth = svgEl('path', { d: 'M37 47.5Q40 50.5 43 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    accessory.push(
      svgEl('path', { d: 'M28 19L40 4L50 19Z', fill: '#524670', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      svgEl('ellipse', { cx: '39', cy: '19.5', rx: '15', ry: '3', fill: '#524670', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8' }),
      svgEl('g', { transform: 'translate(55, 45)' },
        svgEl('circle', { class: 'glow-pulse', cx: '9', cy: '11', r: '10', fill: '#E39D5B', opacity: '0.28' }),
        svgEl('ellipse', { cx: '9', cy: '11', rx: '7', ry: '6', fill: '#D9824B', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6' }),
        svgEl('path', { d: 'M9 5L10 2', stroke: 'var(--accent-sage)', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      )
    );
  } else if (skin === 'payday') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M31 36L32.2 39L35 40L32.2 41L31 44L29.8 41L27 40L29.8 39Z', fill: 'var(--accent-amber)' }),
      svgEl('path', { d: 'M49 36L50.2 39L53 40L50.2 41L49 44L47.8 41L45 40L47.8 39Z', fill: 'var(--accent-amber)' })
    );
    mouth = svgEl('path', { d: 'M36 47.5Q40 52 44 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' });
    accessory.push(svgEl('g', { class: 'glow-pulse' },
      svgEl('path', { d: 'M29 19L31 9L37 14L40 7L43 14L49 9L51 19Z', fill: '#E3B65B', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' })
    ));
    bgParticles.push(
      svgEl('circle', { class: 'snow-1', cx: '15', cy: '18', r: '2.1', fill: '#E3B65B' }),
      svgEl('circle', { class: 'snow-2', cx: '67', cy: '16', r: '2.1', fill: 'var(--accent-sage)' })
    );
  } else if (skin === 'latenight') {
    eyes = svgEl('g', null,
      svgEl('path', { d: 'M27 40H34.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
      svgEl('path', { d: 'M45.5 40H53', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
      svgEl('circle', { cx: '30.8', cy: '42', r: '1.5', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '49.2', cy: '42', r: '1.5', fill: 'var(--ghost-stroke)' })
    );
    mouth = svgEl('circle', { cx: '40', cy: '49', r: '1.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8' });
    accessory.push(
      svgEl('path', { d: 'M18 52Q40 46 62 52V63Q40 59 18 63Z', fill: 'var(--accent-sage)', opacity: '0.32' }),
      svgEl('path', { class: 'glow-pulse', d: 'M62 17A6 6 0 1 0 68 24A4.8 4.8 0 1 1 62 17Z', fill: 'var(--accent-amber)' })
    );
    bgParticles.push(
      svgEl('text', { class: 'zzz-1', x: '55', y: '36', 'font-size': '9', 'font-weight': '600', fill: 'var(--accent-lavender)' }, 'z'),
      svgEl('text', { class: 'zzz-2', x: '61', y: '28', 'font-size': '11', 'font-weight': '600', fill: 'var(--accent-lavender)' }, 'Z')
    );
  } else if (skin === 'hat_smile') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 40Q31 35.5 35 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M45 40Q49 35.5 53 40', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.5 47.5Q40 51.5 43.5 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' });
    accessory.push(
      svgEl('path', { d: 'M31 18L41 5L49 18Z', fill: 'var(--accent-sage)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linejoin': 'round' }),
      svgEl('circle', { cx: '41', cy: '4.2', r: '2.4', fill: 'var(--accent-warm)' })
    );
    bgParticles.push(svgEl('path', { class: 'glow-pulse', d: 'M66 24L67.2 27L70 28L67.2 29L66 32L64.8 29L62 28L64.8 27Z', fill: 'var(--accent-amber)' }));
  } else {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 39H35', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
      svgEl('path', { d: 'M45 39H53', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round' }),
      svgEl('circle', { cx: '31', cy: '41.5', r: '1.8', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '49', cy: '41.5', r: '1.8', fill: 'var(--ghost-stroke)' })
    );
    mouth = svgEl('path', { d: 'M37 48.5H43', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round' });
    accessory.push(svgEl('g', { transform: 'translate(56, 44)' },
      svgEl('path', { d: 'M2 4L4.2 17H12.8L15 4H2Z', fill: 'var(--bg-card)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      svgEl('path', { d: 'M3.5 9.5H13.5L12.8 17H4.2L3.5 9.5Z', fill: 'var(--accent-lavender)', opacity: '0.55' }),
      svgEl('path', { d: 'M9.5 4L11 -1', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6', 'stroke-linecap': 'round' })
    ));
  }

  const tie = skin !== 'newyear'
    ? svgEl('path', { d: 'M40 53L37.9 59L40 61.5L42.1 59L40 53Z', fill: 'var(--accent-sage)', opacity: '0.9' })
    : null;

  return svgEl('svg', { viewBox: '0 0 80 80', width: size, height: size, class: 'ghost-float', fill: 'none', 'aria-hidden': 'true' },
    bgParticles,
    svgEl('ellipse', { cx: '40', cy: '73', rx: '18', ry: '3.2', fill: 'var(--ghost-shadow)' }),
    svgEl('path', { d: 'M19 64V35C19 22.5 28.4 14 40 14C51.6 14 61 22.5 61 35V64C61 64 55.8 59.2 51.5 63C47.2 66.8 44.2 60.5 40 60.5C35.8 60.5 32.8 66.8 28.5 63C24.2 59.2 19 64 19 64Z', fill: 'var(--ghost-body)', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linejoin': 'round' }),
    svgEl('ellipse', { class: 'glow-pulse', cx: '25.5', cy: '45', rx: '3.4', ry: '1.9', fill: 'var(--ghost-blush)' }),
    svgEl('ellipse', { class: 'glow-pulse', cx: '54.5', cy: '45', rx: '3.4', ry: '1.9', fill: 'var(--ghost-blush)' }),
    eyes,
    mouth,
    tie,
    accessory
  );
}

let bubbleTimer = null;
function showGhostBubble(text) {
  const b = document.getElementById('ghostBubble');
  if (!b) return;
  b.textContent = text;
  b.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => b.classList.remove('show'), 3200);
}

function triggerGhostMotion() {
  const art = document.getElementById('homeGhostArt');
  if (!art) return;
  art.classList.remove('ghost-poke');
  void art.offsetWidth;
  art.classList.add('ghost-poke');
}

function pokeGhost() {
  triggerGhostMotion();
  const { skin } = resolveActiveGhostSkin();
  const lines = POKE_LINES[skin] || POKE_LINES.coffee;
  showGhostBubble(lines[Math.floor(Math.random() * lines.length)]);
}

function openModalWithNodes(children, onCancel = null) {
  if (activeModalCancelHandler) {
    const prev = activeModalCancelHandler;
    activeModalCancelHandler = null;
    try { prev(); } catch (e) {}
  }
  activeModalCancelHandler = onCancel;
  const box = document.getElementById('modalBox');
  clearChildren(box);
  const arr = Array.isArray(children) ? children : [children];
  arr.forEach(c => c && box.appendChild(c));
  document.getElementById('modalOverlay').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalOverlay').classList.add('hidden');
  if (activeModalCancelHandler) {
    const fn = activeModalCancelHandler;
    activeModalCancelHandler = null;
    try { fn(); } catch (e) {}
  }
}

function openGhostWardrobeModal() {
  const grid = el('div', { className: 'grid-2-fixed' },
    GHOST_THEMES.map(g => {
      const on = state.ghostOverride === g.id;
      return el('button', {
        type: 'button',
        className: 'subtle-row text-xs',
        style: {
          textAlign: 'left',
          borderColor: on ? 'var(--accent-lavender)' : 'var(--border-hairline)',
          backgroundColor: on ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)',
          color: on ? 'var(--accent-lavender)' : 'var(--text-main)'
        },
        onClick: () => {
          if (commitMutation(s => { s.ghostOverride = g.id; })) {
            renderHome();
            closeModal();
            triggerGhostMotion();
          }
        }
      }, g.label);
    })
  );
  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, '小幽灵节日与动态衣柜'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    grid
  ]);
}

// ==================== ONBOARDING (PERSISTENT DRAFT & NON-DESTRUCTIVE REPLAY) ====================
function syncObStep4InputsToDraft() {
  const d = ensureObDraft();
  const rEl = document.getElementById('obRentAmt');
  const uEl = document.getElementById('obUtilAmt');
  const dEl = document.getElementById('obRentDay');
  const nName = document.getElementById('obNewName');
  const nAmt = document.getElementById('obNewAmt');
  const nCyc = document.getElementById('obNewCycle');
  if (rEl) d.rentAmt = rEl.value;
  if (uEl) d.utilAmt = uEl.value;
  if (dEl) d.rentDay = dEl.value;
  if (nName) d.newName = nName.value;
  if (nAmt) d.newAmt = nAmt.value;
  if (nCyc) d.newCycle = nCyc.value;
}

function renderOnboarding() {
  const d = ensureObDraft();
  const cancelBtn = document.getElementById('obCancelReplayBtn');
  if (cancelBtn) cancelBtn.classList.toggle('hidden', !(isOnboardingReplay || state.onboarded));

  [1, 2, 3, 4].forEach(n => {
    const bar = document.getElementById('ob-bar-' + n);
    if (bar) bar.style.backgroundColor = n <= obStep ? 'var(--accent-lavender)' : 'var(--border-hairline)';
  });
  const box = document.getElementById('obContent');
  clearChildren(box);

  if (obStep === 1) {
    const { skin } = resolveActiveGhostSkin();
    box.appendChild(
      el('div', { style: 'display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px; padding-top:6px;' },
        createGhostSVGElement(skin, 118),
        el('div', { className: 'stack-sm' },
          el('div', { style: 'font-size:20px; font-weight:600;' }, '欢迎来到幽灵记'),
          el('div', { className: 'text-xs text-sub', style: 'line-height:1.7;' },
            '账本与导入账单文件 ',
            el('strong', null, '100% 存在本机离线解析'),
            '，绝不上传服务器。',
            el('br'),
            '日常随手记，漏记几天也没事，随时导账单自动去重补齐。'
          )
        )
      )
    );
    box.appendChild(
      el('div', { className: 'stack-sm' },
        el('button', {
          type: 'button',
          className: 'btn-primary btn-tactile',
          style: 'width:100%;',
          onClick: () => { obStep = 2; renderOnboarding(); }
        }, isOnboardingReplay ? '调整常用渠道与预算计划' : '开始 30 秒配置（全新空白账本）'),
        el('button', {
          type: 'button',
          className: 'text-xs text-sub',
          style: 'padding:10px;',
          onClick: () => startWithDemoData()
        }, '先在隔离示例里逛逛（不改真账）')
      )
    );
  } else if (obStep === 2) {
    const visibleAccounts = d.accounts.filter(a => !a.archived);
    box.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' },
          el('div', { style: 'font-size:18px; font-weight:600;' }, '你平时常用哪些方式付钱？'),
          el('div', { className: 'text-xs text-sub' }, '勾选常用渠道并选 1 个默认主力方式；银行卡尾号可在后续设置或导入账单时自动识别。')
        ),
        el('div', { className: 'grid-2-fixed' },
          visibleAccounts.map(a => el('button', {
            type: 'button',
            className: 'subtle-row text-xs font-medium',
            style: {
              borderColor: a.enabled ? 'var(--accent-lavender)' : 'var(--border-hairline)',
              backgroundColor: a.enabled ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)',
              color: a.enabled ? 'var(--accent-lavender)' : 'var(--text-muted)'
            },
            onClick: () => toggleObAcc(a.id)
          }, `${a.name} ${a.enabled ? '✓' : ''}`))
        ),
        el('div', { className: 'stack-sm', style: 'padding-top:4px;' },
          el('div', { className: 'text-xs text-sub' }, '选 1 个默认主力方式（以后记账不用每次提它）：'),
          el('div', { className: 'row-wrap' },
            visibleAccounts.filter(a => a.enabled).map(a => {
              const def = d.defaultAccountId === a.id;
              return el('button', {
                type: 'button',
                className: 'pill-btn',
                style: {
                  backgroundColor: def ? 'var(--accent-sage-soft)' : 'transparent',
                  borderColor: def ? 'var(--accent-sage)' : 'var(--border-hairline)',
                  color: def ? 'var(--accent-sage)' : 'var(--text-sub)'
                },
                onClick: () => { d.defaultAccountId = a.id; renderOnboarding(); }
              }, `默认用 ${a.name}`);
            })
          )
        )
      )
    );
    box.appendChild(
      el('div', { className: 'row-center' },
        el('button', { type: 'button', className: 'btn-ghost', onClick: () => { obStep = 1; renderOnboarding(); } }, '上一步'),
        el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'flex:1;', onClick: () => { obStep = 3; renderOnboarding(); } }, '下一步')
      )
    );
  } else if (obStep === 3) {
    const baseVal = isOnboardingReplay || d.budgetConfigured ? String(d.baselineIncome) : '';
    const saveVal = isOnboardingReplay || d.budgetConfigured ? String(d.savingsGoal) : '';
    const baseInput = el('input', {
      id: 'obBase',
      type: 'number',
      min: '0',
      step: '0.01',
      placeholder: '可跳过，如 12000',
      value: baseVal,
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:130px; text-align:right;',
      onInput: (e) => { d.baselineIncome = e.target.value; d.budgetConfigured = e.target.value.trim() !== ''; }
    });
    const saveInput = el('input', {
      id: 'obSave',
      type: 'number',
      min: '0',
      step: '0.01',
      placeholder: '可选，如 2000',
      value: saveVal,
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:130px; text-align:right; color:var(--accent-sage);',
      onInput: (e) => { d.savingsGoal = e.target.value; }
    });
    const payInput = el('input', {
      id: 'obPay',
      type: 'number',
      min: '1',
      max: '31',
      value: String(d.payday || 15),
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:90px; text-align:right;',
      onInput: (e) => { d.payday = e.target.value; }
    });

    box.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' },
          el('div', { style: 'font-size:18px; font-weight:600;' }, '存钱计划 & 发薪日（可跳过）'),
          el('div', { className: 'text-xs text-sub' }, '填写后为你估算“今日安心额度”；不想填也可以直接跳过先记账。')
        ),
        el('div', { className: 'stack-sm' },
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', null, '本月到账参考基线'), baseInput),
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', { style: 'color:var(--accent-sage); font-weight:500;' }, '每月计划存下'), saveInput),
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', null, '发薪日（每月几号）'), payInput)
        )
      )
    );
    box.appendChild(
      el('div', { className: 'stack-sm' },
        el('div', { className: 'row-center' },
          el('button', { type: 'button', className: 'btn-ghost', onClick: () => { obStep = 2; renderOnboarding(); } }, '上一步'),
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'flex:1;', onClick: saveObStep3 }, '下一步')
        ),
        el('button', {
          type: 'button',
          className: 'text-xs text-muted',
          style: 'padding:4px;',
          onClick: () => { d.budgetConfigured = false; obStep = 4; renderOnboarding(); }
        }, '暂不设置预算，先去下一步 →')
      )
    );
  } else {
    const rentInp = el('input', {
      id: 'obRentAmt', type: 'number', min: '0', step: '0.01', value: d.rentAmt ?? '0',
      className: 'font-semibold tabular-nums', style: 'width:96px; text-align:right;',
      onInput: (e) => { d.rentAmt = e.target.value; }
    });
    const utilInp = el('input', {
      id: 'obUtilAmt', type: 'number', min: '0', step: '0.01', value: d.utilAmt ?? '0',
      className: 'font-semibold tabular-nums', style: 'width:96px; text-align:right;',
      onInput: (e) => { d.utilAmt = e.target.value; }
    });
    const dayInp = el('input', {
      id: 'obRentDay', type: 'number', min: '1', max: '31', placeholder: '可选', value: d.rentDay ?? '',
      className: 'font-semibold tabular-nums', style: 'width:96px; text-align:right;',
      onInput: (e) => { d.rentDay = e.target.value; }
    });

    const newNameInp = el('input', {
      id: 'obNewName', type: 'text', placeholder: '如：停车月卡 / 视频年费', value: d.newName || '',
      className: 'input-box', style: 'flex:1;',
      onInput: (e) => { d.newName = e.target.value; }
    });
    const newAmtInp = el('input', {
      id: 'obNewAmt', type: 'number', min: '0.01', step: '0.01', placeholder: '金额', value: d.newAmt || '',
      className: 'input-box tabular-nums', style: 'width:78px;',
      onInput: (e) => { d.newAmt = e.target.value; }
    });
    const newCycleSel = el('select', {
      id: 'obNewCycle', className: 'input-box', style: 'width:82px; padding:10px 6px;',
      onChange: (e) => { d.newCycle = e.target.value; }
    },
      el('option', { value: 'monthly', selected: d.newCycle !== 'yearly' }, '按月'),
      el('option', { value: 'yearly', selected: d.newCycle === 'yearly' }, '按年')
    );

    box.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' },
          el('div', { style: 'font-size:18px; font-weight:600;' }, '固定大头账单（可选）'),
          el('div', { className: 'text-xs text-sub' }, '房租/水电预留可交后改实付；点 + 可添停车月卡或年费会员（自动按12个月逐分分摊）。')
        ),
        el('div', { className: 'subtle-row stack-sm text-xs' },
          el('div', { className: 'row-between' }, el('span', null, '房租 / 房贷（没有填 0）'), rentInp),
          el('div', { className: 'row-between' }, el('span', { className: 'text-sub' }, '水电预留（交后可改）'), utilInp),
          el('div', { className: 'row-between' }, el('span', { className: 'text-sub' }, '每月交租提醒日（号）'), dayInp)
        ),
        el('div', { className: 'stack-sm' },
          obTempFixed.map((item, i) => el('div', { className: 'subtle-row row-between text-xs', style: 'padding:8px 12px;' },
            el('span', null,
              item.name, ' ',
              el('span', { className: 'text-muted' }, `(${item.cycle === 'yearly' ? `年费¥${item.amount}÷12` : `¥${item.amount}/月`})`)
            ),
            el('button', {
              type: 'button',
              className: 'text-muted',
              style: 'padding:2px 6px;',
              onClick: () => {
                syncObStep4InputsToDraft();
                obTempFixed.splice(i, 1);
                renderOnboarding();
              }
            }, '✕')
          ))
        ),
        el('div', { className: 'row-center', style: 'gap:6px;' },
          newNameInp, newAmtInp, newCycleSel,
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:10px 13px;', onClick: addObExtraFixed }, '+')
        )
      )
    );
    box.appendChild(
      el('div', { className: 'row-center' },
        el('button', {
          type: 'button',
          className: 'btn-ghost',
          onClick: () => { syncObStep4InputsToDraft(); obStep = 3; renderOnboarding(); }
        }, '上一步'),
        el('button', { type: 'button', className: 'btn-sage btn-tactile', style: 'flex:1;', onClick: finishOnboarding }, '完成，开始记账')
      )
    );
  }
}

function toggleObAcc(id) {
  const d = ensureObDraft();
  const acc = d.accounts.find(a => a.id === id);
  if (!acc) return;
  const enabledCnt = d.accounts.filter(a => a.enabled && !a.archived).length;
  if (acc.enabled && enabledCnt <= 1) { showToast('至少保留 1 个常用方式'); return; }
  acc.enabled = !acc.enabled;
  if (d.defaultAccountId === id && !acc.enabled) {
    const nextDef = d.accounts.find(a => a.enabled && !a.archived);
    if (nextDef) d.defaultAccountId = nextDef.id;
  }
  renderOnboarding();
}

function saveObStep3() {
  const d = ensureObDraft();
  const bRaw = document.getElementById('obBase')?.value?.trim() ?? '';
  const sRaw = document.getElementById('obSave')?.value?.trim() ?? '';
  const pRaw = parseInt(document.getElementById('obPay')?.value, 10);
  if (bRaw !== '') {
    const bc = parseDecimalToCentsStrict(bRaw, false);
    if (bc.cents !== null && bc.cents > 0) {
      d.baselineIncome = centsToYuan(bc.cents);
      d.budgetConfigured = true;
    } else if (bc.cents === 0) {
      d.budgetConfigured = false;
    }
  } else {
    d.budgetConfigured = false;
  }
  if (sRaw !== '') {
    const sc = parseDecimalToCentsStrict(sRaw, false);
    if (sc.cents !== null && sc.cents >= 0) d.savingsGoal = centsToYuan(sc.cents);
  } else {
    d.savingsGoal = 0;
  }
  if (pRaw >= 1 && pRaw <= 31) d.payday = pRaw;
  obStep = 4;
  renderOnboarding();
}

function addObExtraFixed() {
  syncObStep4InputsToDraft();
  const d = ensureObDraft();
  const name = (document.getElementById('obNewName')?.value || d.newName || '').trim();
  const amtRaw = (document.getElementById('obNewAmt')?.value || d.newAmt || '').trim();
  const cycle = document.getElementById('obNewCycle')?.value || d.newCycle || 'monthly';
  const parsed = parseDecimalToCentsStrict(amtRaw, false);
  if (!name || parsed.cents === null || parsed.cents <= 0) {
    showToast('填好有效名称和金额后点 + 即可');
    return;
  }
  obTempFixed.push({
    id: 'f_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
    name,
    amount: centsToYuan(parsed.cents),
    amountCents: parsed.cents,
    utilityReserve: 0,
    utilityReserveCents: 0,
    cycle,
    dueDay: null,
    paidThisMonth: false,
    paidMonths: {}
  });
  d.newName = '';
  d.newAmt = '';
  renderOnboarding();
}

function finishOnboarding() {
  syncObStep4InputsToDraft();
  const d = ensureObDraft();
  const rParsed = parseDecimalToCentsStrict(d.rentAmt || '0', false);
  const uParsed = parseDecimalToCentsStrict(d.utilAmt || '0', false);
  const rCents = rParsed.cents && rParsed.cents > 0 ? rParsed.cents : 0;
  const uCents = uParsed.cents && uParsed.cents > 0 ? uParsed.cents : 0;
  const rDayNum = parseInt(d.rentDay, 10);
  const rDay = (rDayNum >= 1 && rDayNum <= 31) ? rDayNum : null;

  const existingRent = state.fixedBills.find(b => b.id === 'f_rent');
  const nextFixed = [];
  if (rCents > 0 || uCents > 0) {
    nextFixed.push({
      id: 'f_rent',
      name: uCents > 0 ? '房租（含水电预留）' : '房租 / 房贷',
      amount: centsToYuan(rCents),
      amountCents: rCents,
      utilityReserve: centsToYuan(uCents),
      utilityReserveCents: uCents,
      cycle: 'monthly',
      dueDay: rDay,
      paidThisMonth: false,
      paidMonths: existingRent?.paidMonths ? structuredClone(existingRent.paidMonths) : {}
    });
  }
  for (const item of obTempFixed) nextFixed.push(structuredClone(item));

  const ok = commitMutation(s => {
    s.accounts = structuredClone(d.accounts);
    s.defaultAccountId = d.defaultAccountId;
    s.budgetConfigured = Boolean(d.budgetConfigured);
    if (d.budgetConfigured && Number(d.baselineIncome) > 0) {
      s.baselineIncomeCents = toCents(d.baselineIncome, 1200000);
      s.baselineIncome = centsToYuan(s.baselineIncomeCents);
    }
    s.savingsGoalCents = toCents(d.savingsGoal ?? 0, 0);
    s.savingsGoal = centsToYuan(s.savingsGoalCents);
    const p = parseInt(d.payday, 10);
    if (p >= 1 && p <= 31) s.payday = p;
    s.fixedBills = nextFixed;
    s.onboarded = true;
  });
  if (!ok) return;

  isOnboardingReplay = false;
  obDraft = null;
  obTempFixed = [];
  renderAll();
  setTimeout(() => showGhostBubble('准备好啦，随时记账或导入账单吧'), 220);
}

// ==================== METRICS, EXACT AMORTIZATION & SNAPSHOT BALANCES ====================
// Exact 12-month integer-cent amortization: 100.00 CNY -> months 1..4 get 834 cents (8.34), months 5..12 get 833 cents (8.33); 12-month sum === 10000 cents!
function getFixedMonthlyCostCents(b, month1Based = (new Date().getMonth() + 1)) {
  const amtCents = typeof b.amountCents === 'number' ? b.amountCents : toCents(b.amount || 0, 0);
  const utilCents = typeof b.utilityReserveCents === 'number' ? b.utilityReserveCents : toCents(b.utilityReserve || 0, 0);
  if (b.cycle === 'yearly') {
    const base = Math.floor(amtCents / 12);
    const rem = amtCents % 12;
    const extra = (month1Based >= 1 && month1Based <= rem) ? 1 : 0;
    return base + extra + utilCents;
  }
  return amtCents + utilCents;
}

function getFixedMonthlyCost(b, month1Based) {
  return centsToYuan(getFixedMonthlyCostCents(b, month1Based));
}

function doesTxMatchFixedBill(tx, bill) {
  if (!tx || tx.kind !== 'expense' || !bill) return false;
  if (tx.linkedFixedId && tx.linkedFixedId === bill.id) return true;
  if (bill.cycle === 'yearly') return false;
  const billCents = getFixedMonthlyCostCents(bill);
  const tCents = txCents(tx);
  const rawName = (bill.name || (bill.id === 'rent' || bill.id === 'f_rent' ? '房租' : '')).replace(/（.*?）|\(.*?\)/g, '').trim();
  const keywords = [];
  if (/房租|房贷|租金/.test(rawName) || bill.id === 'rent' || bill.id === 'f_rent') keywords.push('房租', '房贷', '租金', '交租');
  if (rawName.length >= 2) keywords.push(rawName.slice(0, 2), rawName);
  const mText = `${tx.merchant || ''} ${tx.category || ''}`;
  const kwHit = keywords.some(k => k && mText.includes(k));
  if (!kwHit) return false;
  // Match if within 25% of planned monthly fixed bill (allowing utility fluctuation)
  return Math.abs(tCents - billCents) <= Math.max(30000, Math.round(billCents * 0.25));
}

function isFixedBillPaidInMonth(b, monthPrefix, monthExpenses) {
  if (b.paidMonths && b.paidMonths[monthPrefix]) return true;
  if (b.paidThisMonth && !b.paidMonthKey) return true; // legacy compat if set without month key in current session
  return monthExpenses.some(tx => doesTxMatchFixedBill(tx, b));
}

function isTxAfterSnapshot(tx, reconciledAt) {
  if (!reconciledAt) return true;
  // Compare normalized date strings; historical backfill dates (e.g. "2020-01-01 09:00") < reconciledAt ("2026-12-17 08:00:00")
  const txDate = (tx.createdAtAfterReconcile || tx.date || '').trim();
  const snapDate = reconciledAt.trim();
  if (txDate.length === 10) return txDate > snapDate.slice(0, 10);
  return txDate > snapDate;
}

function getMetrics() {
  normalizeStateInPlace(state);
  const now = new Date();
  const month1Based = now.getMonth() + 1;
  const todayStr = getTodayISO();
  const nowMonthPrefix = todayStr.slice(0, 7);

  const expenses = state.transactions.filter(t => t.kind === 'expense');
  const monthExpenses = expenses.filter(t => (t.date || '').startsWith(nowMonthPrefix));

  // Prevent double-deducting fixed bills that are already present as actual expense transactions this month!
  const matchedFixedTxIds = new Set();
  let effectiveFixedCents = 0;
  state.fixedBills.forEach(b => {
    const plannedCents = getFixedMonthlyCostCents(b, month1Based);
    const matchingTx = monthExpenses.find(tx => !matchedFixedTxIds.has(tx.id) && doesTxMatchFixedBill(tx, b));
    if (matchingTx) {
      // Actual transaction is already counted in `spentTotalCents`; do NOT reserve planned fixed cost a second time!
      matchedFixedTxIds.add(matchingTx.id);
      const paidOverride = b.paidMonths?.[nowMonthPrefix];
      if (paidOverride && typeof paidOverride.extraUtilityCents === 'number') {
        effectiveFixedCents += paidOverride.extraUtilityCents;
      }
    } else if (b.paidMonths && b.paidMonths[nowMonthPrefix]) {
      effectiveFixedCents += Number(b.paidMonths[nowMonthPrefix].actualCents ?? plannedCents);
    } else {
      effectiveFixedCents += plannedCents;
    }
  });

  const plannedFixedTotalCents = state.fixedBills.reduce((s, b) => s + getFixedMonthlyCostCents(b, month1Based), 0);
  const spentTotalCents = monthExpenses.reduce((s, t) => s + txCents(t), 0);
  const disposableCents = state.baselineIncomeCents - effectiveFixedCents - state.savingsGoalCents - spentTotalCents;

  const { daysToPayday, isPaydayToday, safeDivisorDays } = computePaydayDistance(now, state.payday);
  const todaySpentCents = monthExpenses.filter(t => (t.date || '').startsWith(todayStr)).reduce((s, t) => s + txCents(t), 0);
  // Daily safe cap is computed from disposable BEFORE today's spending so today's cap stays stable while spending today!
  const disposableStartOfTodayCents = disposableCents + todaySpentCents;
  const dailySafeCents = Math.max(0, Math.round(disposableStartOfTodayCents / Math.max(1, safeDivisorDays)));

  const computedAccounts = state.accounts.filter(a => a.enabled && !a.archived).map(acc => {
    const hasSnapshot = acc.reconciledAt && (acc.type === 'liquid' ? acc.reconciledBalanceCents !== null : acc.reconciledDebtCents !== null);
    const isCalibrated = Boolean(
      hasSnapshot ||
      acc.verifiedAt ||
      (acc.type === 'liquid' ? acc.initialBalanceCents !== 0 : acc.initialDebtCents !== 0)
    );

    if (acc.type === 'liquid') {
      let balCents = hasSnapshot ? acc.reconciledBalanceCents : acc.initialBalanceCents;
      state.transactions.forEach(t => {
        if (hasSnapshot && !isTxAfterSnapshot(t, acc.reconciledAt)) return;
        const c = txCents(t);
        if (t.kind === 'expense' && t.accountId === acc.id) balCents -= c;
        else if (t.kind === 'income' && t.accountId === acc.id) balCents += c;
        else if (t.kind === 'transfer') {
          if (t.fromAccountId === acc.id) balCents -= c;
          if (t.toAccountId === acc.id) balCents += c;
        }
      });
      return { ...acc, isCalibrated, currentValueCents: balCents, currentValue: centsToYuan(balCents) };
    } else {
      // Signed debt: positive = owes bank; negative = credit overpayment surplus (溢缴款)
      let signedDebtCents = hasSnapshot ? acc.reconciledDebtCents : acc.initialDebtCents;
      state.transactions.forEach(t => {
        if (hasSnapshot && !isTxAfterSnapshot(t, acc.reconciledAt)) return;
        const c = txCents(t);
        if (t.kind === 'expense' && t.accountId === acc.id) signedDebtCents += c;
        else if (t.kind === 'income' && t.accountId === acc.id) signedDebtCents -= c;
        else if (t.kind === 'transfer') {
          if (t.toAccountId === acc.id) signedDebtCents -= c;
          if (t.fromAccountId === acc.id) signedDebtCents += c;
        }
      });
      const displayDebtCents = Math.max(0, signedDebtCents);
      const surplusCents = signedDebtCents < 0 ? Math.abs(signedDebtCents) : 0;
      return {
        ...acc,
        isCalibrated,
        signedDebtCents,
        surplusCents,
        currentValueCents: displayDebtCents,
        currentValue: centsToYuan(displayDebtCents)
      };
    }
  });

  const liquidAccounts = computedAccounts.filter(a => a.type === 'liquid');
  const creditAccounts = computedAccounts.filter(a => a.type === 'credit');
  const calibratedCount = computedAccounts.filter(a => a.isCalibrated).length;
  const liquidTotalCents = liquidAccounts.filter(a => a.isCalibrated).reduce((s, a) => s + a.currentValueCents, 0);
  // Signed credit debt preserves net assets conservation across overpayments (e.g. 1000 liquid, 100 debt -> pay 150 -> 850 liquid, -50 debt -> net 900!)
  const signedCreditTotalCents = creditAccounts.filter(a => a.isCalibrated).reduce((s, a) => s + a.signedDebtCents, 0);
  const displayCreditTotalCents = creditAccounts.filter(a => a.isCalibrated).reduce((s, a) => s + a.currentValueCents, 0);
  const netAssetsCents = liquidTotalCents - signedCreditTotalCents;

  const upcomingList = [];
  state.fixedBills.filter(b => b.dueDay && !isFixedBillPaidInMonth(b, nowMonthPrefix, monthExpenses)).forEach(b => {
    const diff = computeDueDayDistance(now, b.dueDay);
    if (diff <= 7) upcomingList.push({ type: 'fixed', id: b.id, title: b.name, daysUntil: diff, amount: b.amount, amountCents: b.amountCents, utilityReserve: b.utilityReserve, utilityReserveCents: b.utilityReserveCents });
  });
  creditAccounts.filter(c => c.currentValueCents > 0 && c.dueDay).forEach(c => {
    const diff = computeDueDayDistance(now, c.dueDay);
    if (diff <= 7) upcomingList.push({ type: 'credit', id: c.id, title: `${getAccLabel(c)} 还款`, daysUntil: diff, amount: c.currentValue, amountCents: c.currentValueCents });
  });
  upcomingList.sort((a, b) => a.daysUntil - b.daysUntil);

  return {
    fixedTotalCents: plannedFixedTotalCents,
    fixedTotal: centsToYuan(plannedFixedTotalCents),
    effectiveFixedCents,
    spentTotalCents,
    spentTotal: centsToYuan(spentTotalCents),
    disposableCents,
    disposable: centsToYuan(disposableCents),
    daysToPayday,
    isPaydayToday,
    dailySafeCents,
    dailySafe: centsToYuan(dailySafeCents),
    todaySpentCents,
    todaySpent: centsToYuan(todaySpentCents),
    liquidAccounts,
    creditAccounts,
    calibratedCount,
    liquidTotalCents,
    liquidTotal: centsToYuan(liquidTotalCents),
    creditTotalCents: displayCreditTotalCents,
    creditTotal: centsToYuan(displayCreditTotalCents),
    netAssetsCents,
    netAssets: centsToYuan(netAssetsCents),
    upcoming: upcomingList[0] || null
  };
}

// ==================== QUICK PARSER & VOICE ====================
function matchAccountFromText(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  const enabled = state.accounts.filter(x => x.enabled && !x.archived);
  for (const a of enabled) {
    if (a.last4 && s.includes(a.last4)) return a;
    if (a.name && a.name.length >= 2 && s.includes(a.name.slice(0, 2))) return a;
  }
  if (/信用卡|花呗|贷记卡/.test(s)) return enabled.find(a => a.type === 'credit') || null;
  if (/微信|零钱/.test(s)) return enabled.find(a => a.name.includes('微信')) || null;
  if (/支付宝|余额宝/.test(s)) return enabled.find(a => a.name.includes('支付宝')) || null;
  if (/储蓄卡|借记卡|工资卡|银行卡/.test(s)) return enabled.find(a => a.type === 'liquid' && /储蓄|银行|工资|招行|工行|建行|农行|中行/.test(a.name)) || null;
  return null;
}

function extractSmartAmountsFromText(raw) {
  // Mask out known brand/date/tail-number patterns so "7-11", "85度C", "12306", "尾号1234" aren't mistaken for prices
  let masked = raw
    .replace(/7-11|711|85度[cC]?|12306|315|618|双11|双12/g, m => ' '.repeat(m.length))
    .replace(/尾号\s*\d{4}/g, m => ' '.repeat(m.length))
    .replace(/\(\d{4}\)|（\d{4}）/g, m => ' '.repeat(m.length))
    .replace(/\b\d{1,2}月\d{1,2}[日号]?\b/g, m => ' '.repeat(m.length))
    .replace(/\b\d{1,2}:\d{2}\b/g, m => ' '.repeat(m.length));

  const tokenRe = /(?:[¥￥]\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s*(元|块|块钱|rmb|RMB))?/g;
  const candidates = [];
  let m;
  while ((m = tokenRe.exec(masked)) !== null) {
    const fullMatch = m[0];
    const numStr = m[1];
    const unit = m[2] || '';
    const hasPrefixSymbol = /^[¥￥]/.test(fullMatch.trim());
    const afterStr = masked.slice(m.index + fullMatch.length).trim();
    const beforeStr = masked.slice(0, m.index).trim();

    // Check if followed immediately by quantity measure word without currency unit
    const isQuantity = !unit && !hasPrefixSymbol && /^[杯个份瓶盒袋碗串斤两张件双条次趟天人位折号楼层]/.test(afterStr);
    const hasPriceVerb = /(?:花了|消费|付款|支付|付了|一共|总计|合计|价格|售价)\s*$/.test(beforeStr);

    const strict = parseDecimalToCentsStrict(numStr, false);
    if (strict.ambiguous) {
      return { primaryCents: null, ambiguousDecimal: true, rawToken: numStr, candidates: [] };
    }
    if (strict.cents === null || strict.cents <= 0) continue;

    let priority = 1;
    if (unit || hasPrefixSymbol) priority = 4;
    else if (hasPriceVerb) priority = 3;
    else if (isQuantity) priority = 0;
    else priority = 2;

    candidates.push({
      cents: strict.cents,
      yuan: centsToYuan(strict.cents),
      priority,
      isQuantity,
      index: m.index,
      spanStart: m.index,
      spanEnd: m.index + fullMatch.length,
      rawToken: fullMatch
    });
  }

  if (candidates.length === 0) {
    return { primaryCents: 0, ambiguousDecimal: false, candidates: [] };
  }

  const nonQty = candidates.filter(c => !c.isQuantity);
  const pool = nonQty.length > 0 ? nonQty : candidates;
  const maxPrio = Math.max(...pool.map(c => c.priority));
  const top = pool.filter(c => c.priority === maxPrio);
  // Prefer the last top-priority price token (e.g. "买2样 39" -> 39)
  const chosen = top[top.length - 1];
  return {
    primaryCents: chosen.cents,
    chosenSpan: [chosen.spanStart, chosen.spanEnd],
    ambiguousDecimal: false,
    multipleCandidates: top.length > 1 ? top : [],
    candidates: pool
  };
}

function classifyMerchant(fullText, merchantName = '') {
  const s = `${fullText || ''} ${merchantName || ''}`;
  if (/咖啡|瑞幸|星巴克|库迪|Manner|喜茶|奈雪|霸王茶姬|蜜雪|茶百道|奶茶|茶饮|拿铁|美式/i.test(s)) return '咖啡茶饮';
  if (/美团|三快|汉海信息|大众点评|饿了么|食府|餐厅|餐饮|饭店|酒楼|火锅|烧烤|金拱门|麦当劳|肯德基|必胜客|小吃|面馆|烘焙|蛋糕|外卖|拉面|烤肉|料理|早餐|午餐|午饭|晚饭|晚餐|宵夜|吃面|吃饭|麻辣烫|沙拉/i.test(s)) return '餐饮美食';
  if (/超市|盒马|山姆|永辉|沃尔玛|大润发|华润万家|朴朴|叮咚|便利店|美宜佳|美加|全家|罗森|7-11|711|水果|生鲜|百货|买菜|买水/i.test(s)) return '超市便利';
  if (/顺易通|捷停车|停车|汽车|小米汽车|小米景明|车险|财产保险|保险|加油|石化|石油|充电|ETC|高速|地铁|乘车码|公交|一卡通|滴滴|打车|高德|曹操|12306|铁路|航空|机票|携程|飞猪|去哪儿|通勤/i.test(s)) return '汽车出行';
  if (/腾讯游戏|游戏|Steam|网易|影院|电影|猫眼|淘票票|大麦|演唱会|KTV|剧本杀|健身|台球|会员|视频|音乐|B站|爱奇艺|优酷/i.test(s)) return '休闲娱乐';
  if (/淘宝|天猫|京东|拼多多|唯品会|得物|时装|服饰|服装|卫衣|买衣|买鞋|衣服|鞋子|裤子|裙子|盲盒|手办|优衣库|ZARA|小米商城|Apple|苹果|数码|耳机|键盘|商贸|商城/i.test(s)) return '网购服饰';
  if (/医院|诊所|药房|药店|体检|口腔|牙科|医药|医疗|买药|挂号/i.test(s)) return '医疗健康';
  if (/物业|电网|供电|水务|燃气|电费|水费|房租|房贷|移动|联通|电信|宽带|话费|流量/i.test(s)) return '居家通讯';
  if (/小额贷款|消费金融|分期|借呗|微粒贷/i.test(s)) return '借贷分期';
  if (/群收款|红包|随礼|聚餐|AA|转给|转账给/i.test(s)) return '社交人情';
  const cleanM = (merchantName || '').trim();
  if (/^[\u4e00-\u9fa5]{2,3}$/.test(cleanM) && !/快捷支付|银联|超市|餐饮|地铁|公交|外卖|其他/.test(cleanM)) return '社交人情';
  return '其他';
}

function parseQuickInput(text) {
  const raw = (text || '').trim();
  if (!raw) return null;

  const amtInfo = extractSmartAmountsFromText(raw);
  if (amtInfo.ambiguousDecimal) {
    return {
      kind: 'expense',
      amount: null,
      amountCents: null,
      ambiguousDecimal: true,
      rawToken: amtInfo.rawToken,
      merchant: raw.slice(0, 16),
      category: '其他',
      feeling: 'neutral',
      account: state.accounts.find(a => a.id === state.defaultAccountId && a.enabled && !a.archived) || state.accounts.find(a => a.enabled && !a.archived) || null
    };
  }

  const chosenCents = (draftAmountOverrideCents !== null && amtInfo.candidates.some(c => c.cents === draftAmountOverrideCents))
    ? draftAmountOverrideCents
    : amtInfo.primaryCents;
  const amount = centsToYuan(chosenCents);
  const enabled = state.accounts.filter(a => a.enabled && !a.archived);

  // Strict internal transfer detection: requires explicit repayment intent OR two distinct matched own accounts!
  if (/还信用卡|还花呗|信用卡还款/.test(raw)) {
    const leftSide = raw.split(/还信用卡|还花呗|信用卡还款/)[0] || '';
    const explicitFrom = matchAccountFromText(leftSide);
    const creditAcc = enabled.find(a => a.type === 'credit') || null;
    const fromAcc = (explicitFrom && explicitFrom.type === 'liquid')
      ? explicitFrom
      : (enabled.find(a => a.id === state.defaultAccountId && a.type === 'liquid') || enabled.find(a => a.type === 'liquid') || null);

    if (!creditAcc || !fromAcc || fromAcc.id === creditAcc.id) {
      return {
        kind: 'transfer',
        amount,
        amountCents: chosenCents,
        fromAccount: null,
        toAccount: null,
        needsAccountSetup: true,
        setupHint: !creditAcc ? '尚未启用信用卡账户，请先在设置中开启信用卡后再记还款' : '需要至少两个不同的本人账户才能记内部还款',
        merchant: '还信用卡（待选账户）'
      };
    }
    return {
      kind: 'transfer',
      amount,
      amountCents: chosenCents,
      fromAccount: fromAcc,
      toAccount: creditAcc,
      merchant: `还${getAccLabel(creditAcc)}`
    };
  }

  if (/转到|转入|转至|转给|互转|提现到|提现至|转/.test(raw)) {
    const parts = raw.split(/转到|转入|转至|转给|互转|提现到|提现至|转/);
    if (parts.length >= 2) {
      const f = matchAccountFromText(parts[0] || '');
      const t = matchAccountFromText(parts.slice(1).join(' ') || '');
      // ONLY classify as internal transfer when BOTH payer and payee explicitly match two DIFFERENT own accounts!
      if (f && t && f.id !== t.id) {
        return {
          kind: 'transfer',
          amount,
          amountCents: chosenCents,
          fromAccount: f,
          toAccount: t,
          merchant: t.type === 'credit' ? `还${getAccLabel(t)}` : '账户间内部转账'
        };
      }
      // If user explicitly wrote "提现" (withdrawal between own wallet & bank) with only 1 matched account, require confirmation instead of guessing
      if (/提现/.test(raw) && (!f || !t || f.id === t.id)) {
        return {
          kind: 'transfer',
          amount,
          amountCents: chosenCents,
          fromAccount: null,
          toAccount: null,
          needsAccountSetup: true,
          setupHint: '提现请注明转出与转入的本人账户（如“微信提现到储蓄卡 500”）',
          merchant: '提现（待选账户）'
        };
      }
      // Otherwise (e.g. "转给小明 25"), it is an external payment / expense to another person!
    }
  }

  const overrideAcc = draftAccountOverrideId ? enabled.find(a => a.id === draftAccountOverrideId) : null;
  const matchedAcc = overrideAcc
    || matchAccountFromText(raw)
    || enabled.find(a => a.id === state.defaultAccountId)
    || enabled[0]
    || state.accounts[0];

  const category = draftCategoryOverride || classifyMerchant(raw, raw);

  // Explicit user emotion keywords ALWAYS take priority over automatic category defaults!
  let feeling = draftFeelingOverride;
  if (!feeling) {
    if (/开心|超值|值得|好吃|喜欢|太爽|满足/.test(raw)) feeling = 'happy';
    else if (/加班|好累|累了|委屈|解压|深夜|哄自己|安慰/.test(raw)) feeling = 'treat';
    else if (
      state.learnedRules.essentialMerchants.some(kw => raw.includes(kw)) ||
      ['超市便利', '汽车出行', '咖啡茶饮', '医疗健康', '居家通讯'].includes(category)
    ) {
      feeling = 'essential';
    } else {
      feeling = 'neutral';
    }
  }

  let merchant = raw;
  if (amtInfo.chosenSpan) {
    // Strip the matched price token cleanly while keeping brand/quantity text like "2杯拿铁" or "7-11买水"
    const priceToken = raw.slice(amtInfo.chosenSpan[0], amtInfo.chosenSpan[1]);
    merchant = raw.replace(priceToken, ' ');
  } else {
    merchant = raw.replace(/[¥￥]?\s*\d+(?:\.\d{1,2})?\s*(?:元|块|块钱)?/g, ' ');
  }
  merchant = merchant
    .replace(/用支付宝|用微信|用信用卡|用储蓄卡|花了|付款|支付/g, ' ')
    .replace(/^(?:刚刚|刚才|今天|晚上|中午|早上)\s*/, '')
    .replace(/[，,。！!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!merchant || merchant.length < 2) merchant = category;
  if (merchant.length > 20) merchant = merchant.slice(0, 20) + '…';

  return {
    kind: 'expense',
    amount,
    amountCents: chosenCents,
    multipleCandidates: amtInfo.multipleCandidates || [],
    account: matchedAcc,
    category,
    feeling,
    merchant
  };
}

function cycleDraftAccount() {
  const enabled = state.accounts.filter(a => a.enabled && !a.archived);
  if (enabled.length <= 1) return;
  const p = parseQuickInput(document.getElementById('quickInput').value);
  const curId = p?.account?.id || state.defaultAccountId;
  const idx = enabled.findIndex(a => a.id === curId);
  draftAccountOverrideId = enabled[(idx + 1) % enabled.length].id;
  previewQuickParse();
}

function cycleDraftCategory() {
  const p = parseQuickInput(document.getElementById('quickInput').value);
  const cur = p?.category || '其他';
  const idx = ALL_CATEGORIES.indexOf(cur);
  draftCategoryOverride = ALL_CATEGORIES[(idx + 1) % ALL_CATEGORIES.length];
  previewQuickParse();
}

function previewQuickParse() {
  const val = document.getElementById('quickInput')?.value || '';
  const box = document.getElementById('quickPreview');
  const tagsBox = document.getElementById('quickPreviewTags');
  const guardBox = document.getElementById('gentleGuardBanner');
  const feelBtn = document.getElementById('draftFeelingBtn');
  if (!box || !tagsBox || !guardBox) return;

  const p = parseQuickInput(val);
  clearChildren(tagsBox);

  if (!p || (!p.amountCents && !p.ambiguousDecimal)) {
    box.classList.add('hidden');
    guardBox.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  if (p.ambiguousDecimal) {
    feelBtn.classList.add('hidden');
    guardBox.classList.add('hidden');
    tagsBox.appendChild(el('span', { style: 'color:var(--accent-warm); font-weight:500;' }, `金额「${p.rawToken}」超过两位小数，请修改为准确分值`));
    return;
  }

  if (p.kind === 'transfer') {
    feelBtn.classList.add('hidden');
    guardBox.classList.add('hidden');
    if (p.needsAccountSetup) {
      tagsBox.appendChild(el('span', { style: 'color:var(--accent-amber); font-weight:500;' }, `⚠ ${p.setupHint}`));
    } else {
      tagsBox.appendChild(
        el('span', { style: 'padding:2px 8px; border-radius:999px; background-color:var(--accent-lavender-soft); color:var(--accent-lavender); font-weight:500;' }, '⇄ 内部转账')
      );
      tagsBox.appendChild(el('span', { className: 'font-semibold tabular-nums' }, formatMoney(p.amountCents)));
      tagsBox.appendChild(el('span', { className: 'text-sub' }, `${getAccLabel(p.fromAccount)} → ${getAccLabel(p.toAccount)}`));
    }
    return;
  }

  feelBtn.classList.remove('hidden');
  const f = FEELINGS.find(x => x.id === p.feeling) || FEELINGS[0];

  if (p.multipleCandidates && p.multipleCandidates.length > 1) {
    p.multipleCandidates.forEach(cand => {
      const on = cand.cents === p.amountCents;
      tagsBox.appendChild(el('button', {
        type: 'button',
        className: 'pill-btn tabular-nums',
        style: {
          padding: '2px 8px',
          minHeight: '26px',
          backgroundColor: on ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)',
          borderColor: on ? 'var(--accent-lavender)' : 'var(--border-hairline)',
          color: on ? 'var(--accent-lavender)' : 'var(--text-sub)'
        },
        onClick: () => { draftAmountOverrideCents = cand.cents; previewQuickParse(); }
      }, formatMoney(cand.cents)));
    });
  } else {
    tagsBox.appendChild(el('span', { className: 'font-semibold tabular-nums' }, formatMoney(p.amountCents)));
  }

  tagsBox.appendChild(el('span', { className: 'text-sub' }, p.merchant));
  tagsBox.appendChild(el('button', {
    type: 'button',
    title: '点击切换付款账户',
    style: 'padding:2px 8px; border-radius:999px; background-color:var(--bg-subtle); color:var(--text-sub); border:1px solid var(--border-hairline);',
    onClick: cycleDraftAccount
  }, getAccLabel(p.account)));
  tagsBox.appendChild(el('button', {
    type: 'button',
    title: '点击切换分类',
    style: 'padding:2px 8px; border-radius:999px; background-color:var(--bg-subtle); color:var(--text-sub); border:1px solid var(--border-hairline);',
    onClick: cycleDraftCategory
  }, p.category));
  tagsBox.appendChild(el('button', {
    type: 'button',
    title: '点击切换消费体感',
    style: `padding:2px 8px; border-radius:999px; background-color:${f.bg}; color:${f.color}; font-weight:500;`,
    onClick: cycleDraftFeeling
  }, f.label));

  const thCents = state.guardThresholdCents || 15000;
  const hitGuard = state.learnedRules.guardCategories.find(g => normalizeCategory(g.category) === p.category && p.amountCents >= thCents);
  if (hitGuard) {
    guardBox.classList.remove('hidden');
    document.getElementById('gentleGuardText').textContent = `轻提醒：你之前在「${p.category}」类标记过吃灰，这次超过阈值 ${formatMoney(thCents, { trimZeroCents: true })}，确定需要吗？`;
  } else {
    guardBox.classList.add('hidden');
  }
}

function cycleDraftFeeling() {
  const cur = draftFeelingOverride || parseQuickInput(document.getElementById('quickInput')?.value || '')?.feeling || 'neutral';
  draftFeelingOverride = FEELINGS[(FEELINGS.findIndex(x => x.id === cur) + 1) % FEELINGS.length].id;
  previewQuickParse();
}

function handleQuickSubmit() {
  const input = document.getElementById('quickInput');
  if (!input) return;
  const p = parseQuickInput(input.value);
  if (!p) { showToast('需要包含金额哦，比如“2杯拿铁 39元”'); return; }
  if (p.ambiguousDecimal) {
    showToast(`金额「${p.rawToken}」超过两位小数，请确认具体分值后再记`);
    return;
  }
  if (!p.amountCents || p.amountCents <= 0) {
    showToast('需要包含有效金额哦，比如“吃面 28”');
    return;
  }
  if (p.kind === 'transfer' && p.needsAccountSetup) {
    showToast(p.setupHint || '请先选择明确的转出与转入本人账户');
    openTransferModal(null, centsToYuan(p.amountCents).toFixed(2));
    return;
  }

  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const dateStr = `${getTodayISO()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const createdStamp = getNowLocalISO();
  const newId = (p.kind === 'transfer' ? 'tr_' : 't_') + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

  const newRecord = p.kind === 'transfer'
    ? {
        id: newId,
        kind: 'transfer',
        source: 'manual',
        date: dateStr,
        createdAtAfterReconcile: createdStamp,
        merchant: p.merchant,
        amount: centsToYuan(p.amountCents),
        amountCents: p.amountCents,
        fromAccountId: p.fromAccount.id,
        toAccountId: p.toAccount.id
      }
    : {
        id: newId,
        kind: 'expense',
        source: 'manual',
        date: dateStr,
        createdAtAfterReconcile: createdStamp,
        merchant: p.merchant,
        amount: centsToYuan(p.amountCents),
        amountCents: p.amountCents,
        category: p.category,
        accountId: p.account.id,
        feeling: p.feeling,
        reflection: null
      };

  // Atomic write FIRST: if storage fails, keep input draft intact and do NOT report success!
  const ok = commitMutation(s => {
    s.transactions.unshift(newRecord);
  });
  if (!ok) return;

  input.value = '';
  draftFeelingOverride = null;
  draftAccountOverrideId = null;
  draftCategoryOverride = null;
  draftAmountOverrideCents = null;
  document.getElementById('quickPreview').classList.add('hidden');
  document.getElementById('gentleGuardBanner').classList.add('hidden');

  renderAll();
  triggerGhostMotion();
  if (p.kind === 'transfer') {
    showGhostBubble('内部转账已更新两边余额 ⇄');
  } else {
    showGhostBubble(`已记入 ${getAccLabel(p.account)}`);
  }
  showToast(
    `已记好：${newRecord.merchant} ${formatMoney(newRecord.amountCents)}`,
    '撤销',
    () => undoTransactionById(newId)
  );
}

function undoTransactionById(txId) {
  const target = state.transactions.find(t => t.id === txId);
  if (!target) return;
  if (commitMutation(s => { s.transactions = s.transactions.filter(t => t.id !== txId); })) {
    renderAll();
    showToast('已撤销刚才那笔记录 ✓');
  }
}

function toggleVoiceInput() {
  const btn = document.getElementById('voiceBtn');
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (isRecording && recognition) {
    recognition.stop();
    isRecording = false;
    btn?.classList.remove('mic-recording');
    return;
  }
  if (!SpeechRec) {
    showToast('当前浏览器不支持语音识别，推荐使用手机键盘自带的离线语音键');
    return;
  }

  let acked = false;
  try { acked = localStorage.getItem(VOICE_NOTICE_ACK_KEY) === '1'; } catch (e) {}
  if (!acked) {
    openModalWithNodes([
      el('div', { className: 'row-between' },
        el('span', { className: 'text-sm font-semibold' }, '语音识别隐私说明'),
        el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
      ),
      el('div', { className: 'text-xs text-sub', style: 'line-height:1.65;' },
        '幽灵记的账本和导入文件 100% 在本机处理，不会上传任何服务器。',
        el('br'),
        '但浏览器的 ', el('strong', null, '语音转文字接口（SpeechRecognition）'), ' 由系统或浏览器厂商提供，部分浏览器可能会将语音片段发往厂商语音服务器转写。如果你希望完全离线，建议取消并改用手机输入法自带的端侧离线语音。'
      ),
      el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
        el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消，用键盘输入'),
        el('button', {
          type: 'button',
          className: 'btn-primary btn-tactile',
          onClick: () => {
            try { localStorage.setItem(VOICE_NOTICE_ACK_KEY, '1'); } catch (e) {}
            closeModal();
            startSpeechRecognitionSession();
          }
        }, '知晓并启用语音')
      )
    ]);
    return;
  }
  startSpeechRecognitionSession();
}

function startSpeechRecognitionSession() {
  const btn = document.getElementById('voiceBtn');
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return;
  try {
    recognition = new SpeechRec();
    recognition.lang = 'zh-CN';
    isRecording = true;
    btn?.classList.add('mic-recording');
    recognition.onresult = (e) => {
      const inp = document.getElementById('quickInput');
      if (inp && e.results?.[0]?.[0]?.transcript) {
        inp.value = e.results[0][0].transcript;
        previewQuickParse();
      }
    };
    recognition.onerror = () => {
      isRecording = false;
      btn?.classList.remove('mic-recording');
      showToast('语音识别暂不可用（离线或未授权），请直接打字');
    };
    recognition.onend = () => {
      isRecording = false;
      btn?.classList.remove('mic-recording');
    };
    recognition.start();
  } catch (e) {
    isRecording = false;
    btn?.classList.remove('mic-recording');
    showToast('无法启动麦克风，请直接打字');
  }
}

// ==================== RFC-4180 CSV, MULTI-SHEET XLSX, ZIP & PDF PARSERS ====================
function decodeSmartBuffer(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (/交易时间|交易创建时间|记账日期|交易对方|金额|商品/i.test(utf8)) return utf8;
  try { return new TextDecoder('gb18030').decode(buf); } catch (e) { return utf8; }
}

// Full RFC-4180 CSV state-machine parser (correctly handles quoted fields containing newlines and escaped "" quotes)
function parseCSVToRows(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.trim() === '') {
        inQuotes = true;
        field = '';
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(field.trim());
        if (row.some(cell => cell !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
}

async function unzipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) return { encrypted: false, entries: [] };
  const cdOffset = view.getUint32(eocd + 16, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  let ptr = cdOffset;
  let hasEncrypted = false;
  let totalUnzipped = 0;
  const entries = [];

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const flags = view.getUint16(ptr + 8, true);
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (flags & 1) { hasEncrypted = true; continue; }
    if (name.endsWith('/')) continue;
    totalUnzipped += uncompSize;
    if (totalUnzipped > MAX_UNZIP_TOTAL_BYTES) {
      throw new Error('压缩包展开体积超过本机安全上限（120MB）');
    }

    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compBytes = bytes.subarray(dataStart, dataStart + compSize);

    let dataBuf = null;
    if (method === 0) {
      dataBuf = compBytes.slice().buffer;
    } else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('当前浏览器缺少离线解压支持，请先解压文件后导入');
      }
      const ds = new DecompressionStream('deflate-raw');
      dataBuf = await new Response(new Blob([compBytes]).stream().pipeThrough(ds)).arrayBuffer();
    }
    if (dataBuf) entries.push({ name, data: dataBuf });
  }
  return { encrypted: hasEncrypted, entries };
}

function colRefToIndex(ref, fallbackIdx = 0) {
  const letters = (ref || '').replace(/\d+/g, '');
  if (!letters) return fallbackIdx;
  let idx = 0;
  for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, idx - 1);
}

function parseExcelDateIfSerial(val) {
  const s = String(val || '').trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = parseFloat(s);
    if (num > 30000 && num < 60000) {
      const d = new Date(Math.round((num - 25569) * 86400 * 1000));
      const pad = n => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    }
  }
  return s;
}

async function parseXLSXBuffer(arrayBuffer, fileName) {
  const { entries } = await unzipEntries(arrayBuffer);
  const ssEntry = entries.find(e => /xl\/sharedStrings\.xml$/i.test(e.name));
  // Inspect ALL worksheets in order so summary cover sheets on sheet1 never block transaction data on sheet2+!
  const sheetEntries = entries
    .filter(e => /xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
    .sort((a, b) => {
      const na = parseInt((a.name.match(/sheet(\d+)\.xml/i) || [])[1] || '0', 10);
      const nb = parseInt((b.name.match(/sheet(\d+)\.xml/i) || [])[1] || '0', 10);
      return na - nb;
    });
  if (sheetEntries.length === 0) return [];

  const parser = new DOMParser();
  const sharedStrings = [];
  if (ssEntry) {
    const ssDoc = parser.parseFromString(new TextDecoder('utf-8').decode(ssEntry.data), 'application/xml');
    ssDoc.querySelectorAll('si').forEach(si => {
      const txt = Array.from(si.querySelectorAll('t')).map(t => t.textContent).join('');
      sharedStrings.push(txt);
    });
  }

  let allRecords = [];
  for (const sheetEntry of sheetEntries) {
    const sheetDoc = parser.parseFromString(new TextDecoder('utf-8').decode(sheetEntry.data), 'application/xml');
    const rows = [];
    sheetDoc.querySelectorAll('row').forEach(rowEl => {
      const rowArr = [];
      let autoCol = 0;
      rowEl.querySelectorAll('c').forEach(c => {
        const idx = colRefToIndex(c.getAttribute('r'), autoCol);
        autoCol = idx + 1;
        const type = c.getAttribute('t');
        let val = '';
        if (type === 's') {
          const v = c.querySelector('v');
          val = v ? (sharedStrings[parseInt(v.textContent, 10)] || '') : '';
        } else if (type === 'inlineStr') {
          val = Array.from(c.querySelectorAll('t')).map(t => t.textContent).join('');
        } else {
          const v = c.querySelector('v');
          val = v ? v.textContent : '';
        }
        rowArr[idx] = (val || '').trim();
      });
      if (rowArr.some(x => x)) rows.push(rowArr.map(x => x || ''));
    });
    const parsed = parseBillRows(rows, fileName);
    if (parsed.length > 0) allRecords = allRecords.concat(parsed);
  }
  return allRecords;
}

function parseBillCSVText(text, fileName) {
  const rows = parseCSVToRows(text);
  return parseBillRows(rows, fileName);
}

function parseBillRows(rows, fileName, pdfMeta = null) {
  let headerIdx = -1;
  let fileChannel = pdfMeta?.fileChannel || '储蓄卡';
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const joined = (rows[i] || []).join(',');
    if (/交易时间|交易创建时间|付款时间/.test(joined) && /金额|交易对方|商品|支出/.test(joined)) {
      headerIdx = i;
      fileChannel = /微信|支付方式/.test(joined) && !/收\/付款方式/.test(joined) ? '微信支付' : '支付宝';
      break;
    }
    if (/记账日期|交易日期|日期|时间/.test(joined) && /金额|支出|借方/.test(joined)) {
      headerIdx = i;
      if (!pdfMeta) {
        fileChannel = /微信/.test(fileName || '') ? '微信支付' : (/支付宝/.test(fileName || '') ? '支付宝' : '储蓄卡');
      }
      break;
    }
  }
  if (headerIdx === -1) return [];
  const h = rows[headerIdx].map(x => String(x || '').trim());

  const iTime  = h.findIndex(x => /交易时间|交易创建时间|付款时间|记账日期|交易日期|日期|时间/.test(x));
  const iSum   = h.findIndex(x => /交易摘要|摘要|交易类型|交易分类|业务摘要/.test(x));
  const iPeer  = h.findIndex(x => /交易对方|对手信息|对方户名|商户/.test(x));
  const iItem  = h.findIndex(x => /商品|说明|附言|备注/.test(x));
  const iDir   = h.findIndex(x => /收\/支|收支|借贷标志/.test(x));
  const iDebit = h.findIndex(x => /支出金额|借方发生额|借方金额|转出金额|^支出$/.test(x));
  const iCred  = h.findIndex(x => /收入金额|贷方发生额|贷方金额|转入金额|^收入$/.test(x));
  const hasSplitDebitCredit = iDebit >= 0 && iCred >= 0 && iDebit !== iCred;
  const iAmt   = hasSplitDebitCredit ? -1 : h.findIndex(x => /交易金额|发生额|金额|支出/.test(x));
  const iBal   = h.findIndex(x => /联机余额|账户余额|活期余额|余额/.test(x));
  const iPay   = h.findIndex(x => /支付方式|收\/付款方式/.test(x));
  const iStat  = h.findIndex(x => /交易状态|状态/.test(x));
  const iTxId  = h.findIndex(x => /交易单号|交易订单号|订单号|流水号|交易号/.test(x));
  const iMchId = h.findIndex(x => /商户单号|商家订单号/.test(x));

  const outflows = [];
  const refundRows = [];
  let newestBalDate = '';

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const c = rows[i];
    if (!c || c.length < 3) continue;
    const dt = normalizeBillDateTime(c[iTime]);
    if (!dt) continue;

    // Track chronologically newest running balance (handles both ascending & descending bank statements!)
    if (pdfMeta && iBal >= 0 && c[iBal] !== undefined && String(c[iBal]).trim() !== '') {
      const balParsed = parseDecimalToCentsStrict(String(c[iBal]), true);
      if (balParsed.cents !== null) {
        if (!newestBalDate || dt.fullPrecision > newestBalDate) {
          newestBalDate = dt.fullPrecision;
          pdfMeta.latestBalanceCents = balParsed.cents;
          pdfMeta.latestBalance = centsToYuan(balParsed.cents);
          pdfMeta.latestBalanceDate = dt.dateOnly;
        }
      }
    }

    const status = iStat >= 0 ? String(c[iStat] || '').trim() : '';
    if (/交易关闭|已关闭|失败|已全额退款|全额退款成功|解冻/.test(status)) continue;

    const summary = iSum >= 0 ? String(c[iSum] || '').trim() : '';
    const peer = iPeer >= 0 ? String(c[iPeer] || '').trim() : '';
    const item = iItem >= 0 ? String(c[iItem] || '').trim() : '';
    const sourceTxId = iTxId >= 0 ? String(c[iTxId] || '').trim().replace(/^['`\t]+/, '') : '';
    const merchantOrderId = iMchId >= 0 ? String(c[iMchId] || '').trim().replace(/^['`\t]+/, '') : '';

    let isOutflow = false;
    let isRefundInflow = false;
    let amountCents = 0;
    let dir = '支出';

    if (hasSplitDebitCredit) {
      const debRaw = String(c[iDebit] || '').trim();
      const credRaw = String(c[iCred] || '').trim();
      const debP = debRaw ? parseDecimalToCentsStrict(debRaw, true) : { cents: 0 };
      const credP = credRaw ? parseDecimalToCentsStrict(credRaw, true) : { cents: 0 };
      if (debRaw && debP.cents === null) continue;
      if (credRaw && credP.cents === null) continue;
      const debAbs = Math.abs(debP.cents || 0);
      const credAbs = Math.abs(credP.cents || 0);
      if (debAbs > 0 && credAbs === 0) {
        isOutflow = true;
        amountCents = debAbs;
        dir = '支出';
      } else if (credAbs > 0 && /退款|退货/.test(`${status} ${summary} ${item} ${peer}`)) {
        isRefundInflow = true;
        amountCents = credAbs;
        dir = '退款';
      } else {
        continue;
      }
    } else {
      if (iAmt < 0) continue;
      const rawAmt = String(c[iAmt] || '').trim();
      const amtParsed = parseDecimalToCentsStrict(rawAmt, true);
      if (amtParsed.cents === null || amtParsed.cents === 0) continue;
      const signedCents = amtParsed.cents;

      if (iDir >= 0) {
        dir = String(c[iDir] || '').trim();
        const looksRefund = /退款|退货/.test(`${status} ${summary} ${item}`);
        if (/支出|借/.test(dir)) {
          // WeChat row marked "支出" with status "已退款" (full refund without separate offset needed) -> net 0!
          if (/^已退款$|^退款成功$/.test(status)) continue;
          isOutflow = true;
          amountCents = Math.abs(signedCents);
        } else if (looksRefund && Math.abs(signedCents) > 0) {
          isRefundInflow = true;
          amountCents = Math.abs(signedCents);
        } else {
          continue;
        }
      } else {
        if (signedCents < 0) {
          isOutflow = true;
          amountCents = Math.abs(signedCents);
        } else if (signedCents > 0 && /退款|退货/.test(`${status} ${summary} ${item} ${peer}`)) {
          isRefundInflow = true;
          amountCents = signedCents;
        } else {
          continue;
        }
      }
    }

    let merchant = peer || item || summary || '消费记录';
    if (item && item !== '/' && item !== peer && merchant.length < 10) merchant = `${peer}·${item}`;
    if (summary && !merchant.includes(summary) && /黄金|银证|理财|基金|信用卡|转账/.test(summary)) {
      merchant = `${summary}·${merchant}`;
    }
    merchant = merchant.slice(0, 32);

    const payMethod = pdfMeta?.bankLabel || (iPay >= 0 ? (String(c[iPay] || '').trim() || fileChannel) : fileChannel);
    const recObj = {
      date: dt.normalized,
      dateOnly: dt.dateOnly,
      hasExactTime: dt.hasTime,
      merchant,
      summary,
      peer,
      item,
      status,
      sourceTxId,
      merchantOrderId,
      sourceFile: fileName || '',
      amountCents,
      amount: centsToYuan(amountCents),
      payMethod,
      dir,
      fileChannel,
      accountHolderName: pdfMeta?.accountHolderName || ''
    };

    if (isRefundInflow) refundRows.push(recObj);
    else if (isOutflow) outflows.push(recObj);
  }

  // Net partial / separate refunds against their matching purchase in the batch!
  for (const ref of refundRows) {
    // Priority 1: linked order number prefix; Priority 2: same peer/merchant & purchase date <= refund date & remaining amount >= refund
    let target = null;
    if (ref.merchantOrderId) {
      target = outflows.find(o => o.merchantOrderId && o.merchantOrderId === ref.merchantOrderId && o.amountCents >= ref.amountCents);
    }
    if (!target) {
      const refPeer = (ref.peer || ref.merchant || '').trim();
      const candidates = outflows.filter(o => {
        const oPeer = (o.peer || o.merchant || '').trim();
        const sameShop = refPeer && oPeer && (oPeer === refPeer || oPeer.includes(refPeer) || refPeer.includes(oPeer));
        return sameShop && o.dateOnly <= ref.dateOnly && o.amountCents >= ref.amountCents;
      });
      // Prefer purchase marked "部分退款" or closest prior purchase
      target = candidates.find(o => /退款/.test(o.status || '')) || candidates[candidates.length - 1] || null;
    }
    if (target) {
      if (target.originalAmountCents === undefined) target.originalAmountCents = target.amountCents;
      target.refundedCents = (target.refundedCents || 0) + ref.amountCents;
      target.amountCents -= ref.amountCents;
      target.amount = centsToYuan(target.amountCents);
      target.refundSourceTxIds = [...(target.refundSourceTxIds || []), ref.sourceTxId].filter(Boolean);
    }
  }

  return outflows.filter(o => o.amountCents > 0);
}

function extractLast4(str) {
  const m = String(str || '').match(/[\(（尾号\*Xx\s](\d{4})[\)）]?\D*$/);
  if (m) return m[1];
  const m2 = String(str || '').match(/^(\d{4})$/);
  return m2 ? m2[1] : '';
}

function extractBankBrand(str) {
  const m = String(str || '').match(/(招商|工商|建设|农业|中国|交通|浦发|中信|光大|民生|广发|平安|兴业|邮储|北京|上海|宁波)/);
  return m ? m[1] : '';
}

function resolveOrAutoCreateAccount(payMethod, fileChannel, targetAccounts = state.accounts, learnedSelfCards = state.learnedRules.selfCardLast4s, defaultAccId = state.defaultAccountId) {
  const pm = String(payMethod || '');
  const fc = String(fileChannel || '');
  const last4 = extractLast4(pm);
  const isCredit = /信用|贷记|花呗/.test(pm) || fc === '信用卡';
  const expectedType = isCredit ? 'credit' : 'liquid';
  const bankBrand = extractBankBrand(pm);
  const activeAccounts = targetAccounts.filter(a => !a.archived);

  if (last4) {
    // Match last4 + card type + bank brand (if both specify a bank brand) so different banks sharing a tail number never collide!
    const existing = activeAccounts.find(a => {
      if (a.last4 !== last4) return false;
      if (a.type !== expectedType) return false;
      const accBrand = extractBankBrand(a.name);
      if (bankBrand && accBrand && bankBrand !== accBrand) return false;
      return true;
    });
    if (existing) {
      existing.enabled = true;
      return existing;
    }
    const bankName = bankBrand ? bankBrand + (isCredit ? '信用卡' : '储蓄卡') : (isCredit ? '信用卡' : '银行卡');
    const newAcc = {
      id: 'acc_' + (bankBrand || 'card') + '_' + last4 + '_' + Date.now().toString(36),
      name: bankName,
      last4,
      type: expectedType,
      enabled: true,
      archived: false,
      initialBalance: 0,
      initialBalanceCents: 0,
      initialDebt: 0,
      initialDebtCents: 0,
      reconciledBalanceCents: null,
      reconciledDebtCents: null,
      reconciledAt: null,
      dueDay: isCredit ? 22 : null,
      bindNote: fc === '微信支付' && isCredit ? '微信绑卡' : '',
      verifiedAt: null,
      lastStatementBalance: null,
      lastStatementBalanceDate: null
    };
    targetAccounts.push(newAcc);
    if (learnedSelfCards && !learnedSelfCards.includes(last4)) learnedSelfCards.push(last4);
    return newAcc;
  }

  const enabledOnly = activeAccounts.filter(a => a.enabled);
  const byName = enabledOnly.find(a => a.name && a.name.length >= 2 && (pm.includes(a.name.slice(0, 2)) || fc.includes(a.name.slice(0, 2))));
  return byName || enabledOnly.find(a => a.id === defaultAccId) || enabledOnly[0] || activeAccounts[0];
}

function normMerchantKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s·\-_（）\(\)【】\[\],，.。/]/g, '')
    .replace(/有限公司|分公司|店|门店|消费$/g, '');
}

function isPlatformChannel(ch) {
  return ch === '微信支付' || ch === '支付宝';
}
function isBankChannel(ch) {
  return ch === '储蓄卡' || ch === '信用卡' || /银行|储蓄|信用/.test(ch || '');
}

function merchantsLikelySame(a, b) {
  const ka = normMerchantKey(a);
  const kb = normMerchantKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.length >= 2 && kb.length >= 2 && (ka.includes(kb) || kb.includes(ka))) return true;
  return false;
}

// ==================== SMART IMPORT ANALYSIS & IDEMPOTENT DEDUPLICATION ====================
function runSmartImportAnalysis(rawRecords, importMeta = null) {
  const uncertain = [], highlights = [], normals = [];
  // Self-wallet/investment transfers ONLY (excludes mobile/transit/game/utility top-ups like "移动话费充值"!)
  const INVEST_RE = /零钱提现|提现到|提现至|零钱充值|余额充值|账户充值|钱包充值|保证金充值|余额宝|零钱通|朝朝宝|理财|基金|黄金账户|账户金|积存金|贵金属|银证转账|第三方存管|证券|期货|定期存款|结构性存款|还信用卡|信用卡还款|花呗还款|白条还款|不计收支|转入零钱通/;
  const REAL_CONSUME_TOPUP_RE = /话费|流量|移动|联通|电信|宽带|公交|地铁|乘车|一卡通|ETC|电费|水费|燃气|游戏|点券|会员|视频|音乐|Apple/i;

  const isMockDrill = Boolean(importMeta && importMeta.isMockDrill);
  const usedExistingIds = new Set();
  const batchAccepted = [];

  for (let idx = 0; idx < rawRecords.length; idx++) {
    const rawRec = rawRecords[idx];
    const recCents = typeof rawRec.amountCents === 'number' ? rawRec.amountCents : toCents(rawRec.amount, 0);
    if (recCents <= 0) continue;
    const dtNorm = normalizeBillDateTime(rawRec.date) || {
      normalized: String(rawRec.date || getTodayISO()),
      dateOnly: String(rawRec.date || getTodayISO()).slice(0, 10),
      hasTime: String(rawRec.date || '').length > 10
    };
    const rec = {
      ...rawRec,
      amountCents: recCents,
      amount: centsToYuan(recCents),
      date: dtNorm.normalized,
      dateOnly: dtNorm.dateOnly,
      hasExactTime: rawRec.hasExactTime !== undefined ? rawRec.hasExactTime : dtNorm.hasTime
    };

    const fullText = `${rec.summary || ''} ${rec.merchant || ''} ${rec.peer || ''} ${rec.dir || ''}`;
    // IMPORTANT (P1 #06): Only extract TARGET/PAYEE card last-4 from peer/merchant, NEVER from payer's rec.payMethod!
    const targetLast4 = extractLast4(rec.peer || '') || extractLast4(rec.merchant || '');

    // Layer 1A: Investment / Gold / Securities / Self-Wallet Funding / Credit Repayment
    if (INVEST_RE.test(fullText) && !REAL_CONSUME_TOPUP_RE.test(fullText)) {
      highlights.push({ ...rec, _hiId: 'hi_' + idx, reason: '投资理财 / 黄金证券 / 还款周转（不计入消费）' });
      continue;
    }
    if (/^提现$|^充值$/.test((rec.merchant || '').trim()) && !REAL_CONSUME_TOPUP_RE.test(fullText)) {
      highlights.push({ ...rec, _hiId: 'hi_' + idx, reason: '钱包余额提现/充值周转（不计入消费）' });
      continue;
    }

    // Layer 1B: Same-name self-transfer detected from bank PDF header (户名)
    if (/转账|汇款|互转/.test(fullText) && rec.accountHolderName && (rec.peer === rec.accountHolderName || (rec.merchant || '').includes(rec.accountHolderName))) {
      highlights.push({ ...rec, _hiId: 'hi_' + idx, reason: '同名自有账户互转（不计入消费）' });
      continue;
    }

    // Layer 1C: Transfer to a card whose payee description carries a 4-digit card tail
    if (/转账|互转|汇款/.test(`${rec.merchant || ''} ${rec.summary || ''}`) && targetLast4) {
      if (state.learnedRules.selfCardLast4s.includes(targetLast4)) {
        highlights.push({ ...rec, _hiId: 'hi_' + idx, reason: `收款尾号 (${targetLast4}) 在自有卡记忆中 → 自动归为内部转账` });
        continue;
      } else {
        uncertain.push({
          id: 'u_' + idx + '_' + Math.random().toString(36).slice(2, 6),
          type: 'self_card',
          last4: targetLast4,
          rec,
          question: `发现转往尾号 (${targetLast4}) 的记录「${rec.merchant} · ${formatMoney(rec.amountCents)}」— 收款卡是你本人的卡（内部转账）还是付给他人？`,
          resolved: null
        });
        continue;
      }
    }

    // Layer 2A: Exact Idempotency Check against existing ledger AND earlier items in the SAME batch!
    const matchExactDup = (cand) => {
      if (cand.kind && cand.kind !== 'expense') return false;
      if (txCents(cand) !== rec.amountCents) return false;
      const candChannel = cand.fileChannel || '';
      // If both have source order IDs on the same channel: exact order ID match!
      if (rec.sourceTxId && cand.sourceTxId && (!candChannel || !rec.fileChannel || candChannel === rec.fileChannel)) {
        return rec.sourceTxId === cand.sourceTxId;
      }
      // If both have distinct non-empty sourceTxIds on the same channel, they are 2 distinct orders (keep both!)
      if (rec.sourceTxId && cand.sourceTxId && rec.sourceTxId !== cand.sourceTxId) {
        return false;
      }
      // Otherwise require exact timestamp + same channel + same normalized merchant
      const sameTimestamp = (cand.date || '') === rec.date;
      const sameChan = (cand.fileChannel || '') === (rec.fileChannel || '');
      const sameShop = normMerchantKey(cand.merchant) === normMerchantKey(rec.merchant);
      return sameTimestamp && sameChan && sameShop;
    };

    const existingExact = state.transactions.find(t => !usedExistingIds.has(t.id) && matchExactDup(t));
    if (existingExact) {
      usedExistingIds.add(existingExact.id);
      highlights.push({ ...rec, _hiId: 'hi_' + idx, matchedTxId: existingExact.id, reason: `与账本已有「${existingExact.merchant}」原单重复，已幂等跳过` });
      continue;
    }

    const batchExact = batchAccepted.find(b => !b._batchDupConsumed && matchExactDup(b));
    if (batchExact) {
      highlights.push({ ...rec, _hiId: 'hi_' + idx, reason: `本批次内重复记录「${batchExact.merchant}」，已自动去重` });
      continue;
    }

    // Layer 2B: 1-to-1 Cross-Channel & Manual Entry Reconciliation (Same Day + Exact Same Integer Cents)
    const sameDaySameCentsCandidates = state.transactions.filter(t =>
      t.kind === 'expense' &&
      !usedExistingIds.has(t.id) &&
      txCents(t) === rec.amountCents &&
      (t.date || '').slice(0, 10) === rec.dateOnly
    );

    let crossMatched = null;
    let ambiguousManualCandidate = null;

    for (const cand of sameDaySameCentsCandidates) {
      const candChan = cand.fileChannel || (cand.source === 'manual' ? 'manual' : '');
      const recChan = rec.fileChannel || '';

      // 1) Platform (WeChat/Alipay) <-> Bank Statement (Debit/Credit)
      if ((isPlatformChannel(candChan) && isBankChannel(recChan)) || (isBankChannel(candChan) && isPlatformChannel(recChan))) {
        const bankSideText = isBankChannel(recChan) ? `${rec.merchant} ${rec.summary} ${rec.payMethod}` : `${cand.merchant} ${cand.payMethod || ''}`;
        const platSidePay = isPlatformChannel(recChan) ? (rec.payMethod || '') : (cand.payMethod || '');
        const bankLast4 = extractLast4(isBankChannel(recChan) ? rec.payMethod : (cand.payMethod || ''));
        const platLast4 = extractLast4(platSidePay);
        const last4Compatible = (!bankLast4 || !platLast4 || bankLast4 === platLast4);
        const looksPlatformGateway = /财付通|微信|支付宝|快捷支付|银联|网联|消费/.test(bankSideText) || merchantsLikelySame(cand.merchant, rec.merchant);
        if (last4Compatible && looksPlatformGateway) {
          crossMatched = cand;
          break;
        }
      }

      // 2) Manual Quick Entry <-> Imported Bill
      if (cand.source === 'manual' || !cand.fileChannel) {
        if (merchantsLikelySame(cand.merchant, rec.merchant) || /消费$/.test(cand.merchant || '')) {
          crossMatched = cand;
          break;
        } else {
          ambiguousManualCandidate = cand;
        }
      }
      // Note: If BOTH are from the same bill channel (e.g. WeChat "早餐 12元" vs WeChat "午餐 12元") with DIFFERENT merchants, NEVER swallow!
    }

    if (crossMatched) {
      usedExistingIds.add(crossMatched.id);
      highlights.push({
        ...rec,
        _hiId: 'hi_' + idx,
        matchedTxId: crossMatched.id,
        enrichMerchant: isPlatformChannel(rec.fileChannel) ? rec.merchant : null,
        reason: `与已记「${crossMatched.merchant}」跨渠道匹配（保留原心情与商户）`
      });
      continue;
    }

    if (ambiguousManualCandidate) {
      usedExistingIds.add(ambiguousManualCandidate.id);
      uncertain.push({
        id: 'u_' + idx + '_' + Math.random().toString(36).slice(2, 6),
        type: 'dup_candidate',
        matchedTxId: ambiguousManualCandidate.id,
        rec,
        question: `同日同金额（${formatMoney(rec.amountCents)}）：导入「${rec.merchant}」与手记「${ambiguousManualCandidate.merchant}」是同一笔消费还是两笔不同支出？`,
        resolved: null
      });
      batchAccepted.push(rec);
      continue;
    }

    // Layer 3: Large supermarket / wholesale 1-time confirmation
    if (rec.amountCents >= 30000 && /山姆|开市客|Costco|大润发|麦德龙/i.test(rec.merchant || '')) {
      const kw = (rec.merchant || '').slice(0, 2);
      if (state.learnedRules.essentialMerchants.includes(kw)) {
        const accepted = { ...rec, category: '超市便利', feeling: 'essential', note: '记忆白名单→刚需' };
        normals.push(accepted);
        batchAccepted.push(accepted);
        continue;
      } else {
        uncertain.push({
          id: 'u_' + idx + '_' + Math.random().toString(36).slice(2, 6),
          type: 'essential_merchant',
          keyword: kw,
          rec,
          question: `「${rec.merchant} · ${formatMoney(rec.amountCents)}」金额较大 — 将「${kw}」归为日常刚需（免 7 天回看）吗？`,
          resolved: null
        });
        batchAccepted.push(rec);
        continue;
      }
    }

    const cat = classifyMerchant(fullText, rec.peer || rec.merchant);
    const isEss = state.learnedRules.essentialMerchants.some(kw => fullText.includes(kw)) || ['超市便利', '医疗健康', '居家通讯'].includes(cat);
    const accepted = { ...rec, category: cat, feeling: isEss ? 'essential' : 'neutral' };
    normals.push(accepted);
    batchAccepted.push(accepted);
  }

  // Normalize statement balance metadata into an array of { bankLabel, fileChannel, latestBalance, latestBalanceDate }
  const statementMetas = [];
  if (importMeta) {
    if (Array.isArray(importMeta.statementMetas)) {
      statementMetas.push(...importMeta.statementMetas);
    } else if (importMeta.latestBalance !== null && importMeta.latestBalance !== undefined && importMeta.bankLabel) {
      statementMetas.push(importMeta);
    }
  }

  stagingShowAllHighlights = false;
  stagingShowAllNormals = false;
  stagingResult = {
    isMockDrill,
    uncertain,
    highlights,
    normals,
    meta: importMeta,
    statementMetas,
    fileReports: importMeta?.fileReports || [],
    pendingRules: { selfCards: [], essentialKws: [] }
  };
  renderImportStaging();
  renderNav();
}

// ==================== PASSWORD MODAL FOR ENCRYPTED ZIP & PDF ====================
function promptFilePassword(fileName, kind = 'zip', isRetry = false) {
  return new Promise((resolve) => {
    let settled = false;
    const title = kind === 'pdf' ? '需要 PDF 打开密码' : (kind === 'backup' ? '输入备份加密密码' : '需要压缩包解压密码');
    const hint = kind === 'pdf'
      ? '银行流水 PDF 通常以身份证后6位或手机号后6位作为密码。'
      : (kind === 'backup' ? '密码仅在本机通过 Web Crypto 加密或解密备份，绝不上传。' : '微信/支付宝账单的 6 位解压密码可在原邮件或微信通知里看到。');

    const pwInput = el('input', {
      id: 'filePwInput',
      type: 'password',
      autocomplete: 'off',
      placeholder: '输入密码（支持直接粘贴）',
      className: 'input-box font-semibold'
    });

    const settle = (val) => {
      if (settled) return;
      settled = true;
      pwInput.value = '';
      activeModalCancelHandler = null;
      document.getElementById('modalOverlay').classList.add('hidden');
      resolve(val);
    };

    pwInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') settle(pwInput.value.trim());
    });

    openModalWithNodes([
      el('div', { className: 'row-between' },
        el('span', { className: 'text-sm font-semibold' }, title),
        el('button', { id: 'pwCancelX', type: 'button', className: 'text-xs text-muted', onClick: () => settle(null) }, '✕')
      ),
      el('div', { className: 'text-xs text-sub', style: 'line-height:1.5;' },
        el('div', { className: 'font-medium truncate', style: 'color:var(--text-main); margin-bottom:4px;' }, String(fileName || '')),
        el('div', null, `${hint} 密码仅用于本机解密，绝不上传或保存。`)
      ),
      isRetry ? el('div', { className: 'text-xs font-medium', style: 'color:var(--accent-warm);' }, '密码不正确，请核对后重新输入') : null,
      pwInput,
      el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
        el('button', { id: 'pwCancelBtn', type: 'button', className: 'btn-ghost', onClick: () => settle(null) }, '取消'),
        el('button', { id: 'pwSubmitBtn', type: 'button', className: 'btn-primary btn-tactile', onClick: () => settle(pwInput.value.trim()) }, kind === 'backup' ? '确认' : '确认解密')
      )
    ], () => {
      if (!settled) {
        settled = true;
        pwInput.value = '';
        resolve(null);
      }
    });

    setTimeout(() => pwInput.focus(), 60);
  });
}

// ==================== ENCRYPTED & UNENCRYPTED ZIP EXTRACTOR ====================
async function parseZipBufferWithPassword(arrayBuffer, fileName) {
  if (typeof zip === 'undefined') {
    const { entries } = await unzipEntries(arrayBuffer);
    return parseExtractedZipEntries(entries, fileName);
  }
  zip.configure({ useWebWorkers: false });
  const reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(arrayBuffer)));
  let results = [];
  let subReports = [];
  let statementMetas = [];
  let sawImagePdf = false;
  try {
    const entries = await reader.getEntries();
    let password = '';
    const hasEncrypted = entries.some(e => !e.directory && e.encrypted);
    if (hasEncrypted) {
      password = await promptFilePassword(fileName, 'zip', false);
      if (password === null) { await reader.close(); return { records: [], cancelled: true, subReports }; }
    }

    let totalBytes = 0;
    for (const entry of entries) {
      if (entry.directory) continue;
      const lower = (entry.filename || '').toLowerCase();
      if (!/\.(csv|txt|xlsx|xls|pdf)$/.test(lower)) continue;
      if (lower.endsWith('.xls')) {
        subReports.push({ name: entry.filename, status: 'unsupported', detail: '旧版 .xls 请另存为 .xlsx/.csv' });
        continue;
      }
      totalBytes += Number(entry.uncompressedSize || 0);
      if (totalBytes > MAX_UNZIP_TOTAL_BYTES) {
        throw new Error('压缩包展开大小超过安全限制（120MB）');
      }

      let u8 = null;
      let attempts = 0;
      while (attempts < 4) {
        try {
          u8 = await entry.getData(new zip.Uint8ArrayWriter(), entry.encrypted ? { password } : {});
          break;
        } catch (err) {
          if (entry.encrypted && /password|invalid|signature|corrupt|decrypt/i.test(String(err))) {
            attempts++;
            password = await promptFilePassword(fileName, 'zip', true);
            if (password === null) { await reader.close(); return { records: [], cancelled: true, subReports }; }
          } else {
            throw err;
          }
        }
      }
      if (!u8) continue;
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      const sub = await parseSingleBuffer(buf, entry.filename);
      if (sub.isImagePdf) sawImagePdf = true;
      if (sub.meta && sub.meta.latestBalance !== null && sub.meta.latestBalance !== undefined) {
        statementMetas.push(sub.meta);
      }
      const recs = sub.records || [];
      results = results.concat(recs);
      subReports.push({
        name: entry.filename,
        status: sub.cancelled ? 'cancelled' : (sub.isImagePdf ? 'image_pdf' : (recs.length ? 'ok' : 'empty')),
        count: recs.length
      });
    }
  } finally {
    try { await reader.close(); } catch (e) {}
  }
  return { records: results, cancelled: false, isImagePdf: sawImagePdf, statementMetas, subReports };
}

async function parseExtractedZipEntries(entries, parentName) {
  let records = [];
  let statementMetas = [];
  for (const ent of entries) {
    const sub = await parseSingleBuffer(ent.data, ent.name || parentName);
    if (sub.meta && sub.meta.latestBalance !== null && sub.meta.latestBalance !== undefined) {
      statementMetas.push(sub.meta);
    }
    records = records.concat(sub.records || []);
  }
  return { records, cancelled: false, statementMetas };
}

// ==================== LOCAL PDF BANK STATEMENT PARSER (PDF.js v4.10.38) ====================
async function waitForPdfJsReady(maxWaitMs = 2500) {
  const start = Date.now();
  while (typeof pdfjsLib === 'undefined' && Date.now() - start < maxWaitMs) {
    await new Promise(r => setTimeout(r, 40));
  }
  return typeof pdfjsLib !== 'undefined';
}

async function parsePDFBuffer(arrayBuffer, fileName) {
  const ready = await waitForPdfJsReady();
  if (!ready) {
    showToast('PDF 引擎尚未加载完成，请稍后重试');
    return { records: [], isImagePdf: false };
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

  let pdf = null;
  let password = undefined;
  let isRetry = false;
  for (let tries = 0; tries < 4; tries++) {
    try {
      const task = pdfjsLib.getDocument({
        data: arrayBuffer.slice(0),
        cMapUrl: './vendor/cmaps/',
        cMapPacked: true,
        isEvalSupported: false,
        password
      });
      pdf = await task.promise;
      break;
    } catch (err) {
      if (err && err.name === 'PasswordException') {
        password = await promptFilePassword(fileName, 'pdf', isRetry || err.code === 2);
        isRetry = true;
        if (password === null) return { records: [], cancelled: true };
      } else {
        throw err;
      }
    }
  }
  if (!pdf) return { records: [], isImagePdf: false };
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(`PDF 页数（${pdf.numPages}页）超过本机单次解析上限（${MAX_PDF_PAGES}页），请分段导出`);
  }

  const allLines = [];
  let totalChars = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const rows = [];
    for (const item of tc.items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      totalChars += str.length;
      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? item.transform[5] : 0;
      let row = rows.find(r => Math.abs(r.y - y) <= 3.8);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push({ x, str });
    }
    rows.sort((a, b) => b.y - a.y);

    // Detect page width dynamically for wrapped rightmost column merging
    const maxPageX = rows.reduce((mx, r) => Math.max(mx, ...r.items.map(i => i.x)), 0);
    const peerColThreshold = maxPageX > 480 ? 370 : Math.max(320, maxPageX * 0.68);

    for (let idx = 0; idx < rows.length; idx++) {
      rows[idx].items.sort((a, b) => a.x - b.x);
      const r = rows[idx];
      const hasDate = r.items.some(i => /^\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}$/.test(i.str));
      if (!hasDate && r.items.length === 1 && r.items[0].x >= peerColThreshold && !/^\d+\/\d+$/.test(r.items[0].str)) {
        const prev = rows[idx - 1];
        const next = rows[idx + 1];
        const prevHasDate = prev && prev.items.some(i => /^\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}$/.test(i.str));
        const nextHasDate = next && next.items.some(i => /^\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}$/.test(i.str));
        if (nextHasDate && Math.abs(r.y - next.y) <= 18) {
          next.items.push({ x: r.items[0].x, str: r.items[0].str });
          r._merged = true;
        } else if (prevHasDate && Math.abs(prev.y - r.y) <= 18) {
          prev.items.push({ x: r.items[0].x, str: r.items[0].str });
          r._merged = true;
        }
      }
    }
    for (const r of rows) {
      if (r._merged) continue;
      r.items.sort((a, b) => a.x - b.x);
      const mergedCols = [];
      const peerParts = [];
      const mergeX = peerColThreshold + 10;
      for (const it of r.items) {
        if (it.x >= mergeX) peerParts.push(it.str);
        else mergedCols.push(it.str);
      }
      if (peerParts.length) mergedCols.push(peerParts.join(''));
      allLines.push(mergedCols);
    }
  }

  if (totalChars < 25) {
    return { records: [], isImagePdf: true };
  }

  const headerText = allLines.slice(0, 25).map(r => r.join(' ')).join(' ');
  const bankMatch = (headerText + ' ' + (fileName || '')).match(/(招商|工商|建设|农业|中国|交通|浦发|中信|光大|民生|广发|平安|兴业|邮储|北京|上海|宁波)银行?/);
  const isCreditPdf = /信用卡|贷记卡|账单明细|应还款额/.test(headerText + ' ' + (fileName || ''));
  const cardNumMatch = headerText.match(/(?:卡号|账号|账户|Account)[^\d]{0,10}[\d\*Xx\s]{4,22}(\d{4})/i);
  const last4 = cardNumMatch ? cardNumMatch[1] : '';
  const holderMatch = headerText.match(/户\s*名\s*[：:]\s*([^\s|账号Account]+)/);
  const accountHolderName = holderMatch ? holderMatch[1].trim() : '';
  const bankLabel = (bankMatch ? bankMatch[1] + (isCreditPdf ? '信用卡' : '储蓄卡') : (isCreditPdf ? '信用卡' : '银行卡')) + (last4 ? `(${last4})` : '');

  const pdfMeta = {
    bankLabel,
    last4,
    accountHolderName,
    fileChannel: isCreditPdf ? '信用卡' : '储蓄卡',
    latestBalance: null,
    latestBalanceCents: null,
    latestBalanceDate: null
  };

  // Primary structured table parser
  const tableRecords = parseBillRows(allLines, fileName, pdfMeta);
  if (tableRecords.length > 0 || allLines.slice(0, 35).some(r => /记账日期|交易日期|交易金额|联机余额/.test(r.join(',')))) {
    return { records: tableRecords, isImagePdf: false, meta: pdfMeta };
  }

  // Hardened fallback heuristic parser: strictly distinguishes [txAmount, runningBalance]!
  const records = [];
  const dateRe = /(\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}|\b20\d{6}\b)/;
  const amtRe = /([+-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\b/g;
  let newestBalDate = '';

  for (const tokens of allLines) {
    const line = tokens.join(' ').trim();
    const dm = line.match(dateRe);
    if (!dm) continue;

    const timeM = line.match(/\b(\d{2}:\d{2})(?::\d{2})?\b/);
    const rawDateCandidate = dm[1] + (timeM ? ' ' + timeM[1] : '');
    const dt = normalizeBillDateTime(rawDateCandidate);
    if (!dt) continue;

    const amtMatches = [...line.matchAll(amtRe)].map(m => m[1].replace(/\s+/g, ''));
    if (amtMatches.length === 0) continue;

    // First decimal token is the transaction amount; second token (if present) is running balance (which may itself be negative!)
    const txToken = amtMatches[0];
    if (amtMatches.length >= 2) {
      const balParsed = parseDecimalToCentsStrict(amtMatches[1], true);
      if (balParsed.cents !== null && (!newestBalDate || dt.fullPrecision > newestBalDate)) {
        newestBalDate = dt.fullPrecision;
        pdfMeta.latestBalanceCents = balParsed.cents;
        pdfMeta.latestBalance = centsToYuan(balParsed.cents);
        pdfMeta.latestBalanceDate = dt.dateOnly;
      }
    }

    // NEVER inspect running balance sign (`amtMatches[1]`) to decide whether `txToken` is an expense!
    let isExpense = false;
    if (txToken.startsWith('-')) {
      isExpense = true;
    } else if (txToken.startsWith('+')) {
      isExpense = false;
    } else if (/工资|代发|利息|转入|退款|收入|贷方/.test(line)) {
      isExpense = false;
    } else if (/支出|消费|扣款|快捷支付|财付通|支付宝|美团|微信|借方|转出|POS|网银|刷卡/.test(line) || isCreditPdf) {
      isExpense = true;
    }
    if (!isExpense) continue;

    const parsedTx = parseDecimalToCentsStrict(txToken, true);
    if (parsedTx.cents === null || parsedTx.cents === 0) continue;
    const amountCents = Math.abs(parsedTx.cents);

    let summary = line
      .replace(dateRe, '')
      .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, '')
      .replace(amtRe, '')
      .replace(/人民币|CNY|RMB|支出|消费|借|贷/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!summary || summary.length < 2) summary = '银行卡消费';
    summary = summary.slice(0, 28);

    records.push({
      date: dt.normalized,
      dateOnly: dt.dateOnly,
      hasExactTime: dt.hasTime,
      merchant: summary,
      summary,
      peer: '',
      sourceFile: fileName || '',
      amountCents,
      amount: centsToYuan(amountCents),
      payMethod: bankLabel,
      dir: '支出',
      fileChannel: isCreditPdf ? '信用卡' : '储蓄卡',
      accountHolderName
    });
  }
  return { records, isImagePdf: false, meta: pdfMeta };
}

function isBinaryOLE2(buf) {
  if (!buf || buf.byteLength < 8) return false;
  const b = new Uint8Array(buf, 0, 8);
  return b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;
}

function isZipMagic(buf) {
  if (!buf || buf.byteLength < 4) return false;
  const b = new Uint8Array(buf, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4B;
}

function isPdfMagic(buf) {
  if (!buf || buf.byteLength < 5) return false;
  const s = new TextDecoder('ascii').decode(new Uint8Array(buf, 0, 5));
  return s === '%PDF-';
}

async function parseSingleBuffer(buf, fileName) {
  if (buf && buf.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error(`文件「${fileName}」超过 50MB 单文件安全限制`);
  }
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.xls') || isBinaryOLE2(buf)) {
    return { records: [], unsupportedFormat: '暂不支持旧版 .xls 二进制表格，请用 Excel/WPS 另存为 .xlsx 或 .csv 后导入' };
  }
  if (lower.endsWith('.pdf') || isPdfMagic(buf)) {
    return await parsePDFBuffer(buf, fileName);
  }
  if (lower.endsWith('.xlsx')) {
    return { records: await parseXLSXBuffer(buf, fileName) };
  }
  if (lower.endsWith('.zip') || isZipMagic(buf)) {
    // Distinguish .xlsx chosen via "All Files" picker vs regular .zip
    if (!lower.endsWith('.zip')) {
      const probe = await unzipEntries(buf).catch(() => ({ entries: [] }));
      if (probe.entries?.some(e => /^xl\/workbook\.xml$/i.test(e.name))) {
        return { records: await parseXLSXBuffer(buf, fileName) };
      }
    }
    return await parseZipBufferWithPassword(buf, fileName);
  }
  return { records: parseBillCSVText(decodeSmartBuffer(buf), fileName) };
}

function handleFileDrop(e) {
  e.preventDefault();
  document.getElementById('dropZone').style.borderColor = 'var(--border-strong)';
  if (e.dataTransfer?.files?.length) processUploadedFiles(Array.from(e.dataTransfer.files));
}

function handleFileSelect(e) {
  if (e.target.files?.length) {
    processUploadedFiles(Array.from(e.target.files));
    e.target.value = '';
  }
}

async function processUploadedFiles(files) {
  let all = [];
  let sawImagePdf = false;
  let unsupportedMsgs = [];
  const statementMetas = [];
  const fileReports = [];

  showToast('正在本机离线解析账单…');
  try {
    for (const f of files) {
      if (f.size > MAX_IMPORT_FILE_BYTES) {
        fileReports.push({ name: f.name, status: 'error', detail: '超过 50MB 上限' });
        continue;
      }
      const buf = await f.arrayBuffer();
      const res = await parseSingleBuffer(buf, f.name);
      if (res.unsupportedFormat) {
        unsupportedMsgs.push(res.unsupportedFormat);
        fileReports.push({ name: f.name, status: 'unsupported', detail: res.unsupportedFormat });
        continue;
      }
      if (res.cancelled) {
        fileReports.push({ name: f.name, status: 'cancelled', detail: '已取消输入密码' });
        continue;
      }
      if (res.isImagePdf) sawImagePdf = true;
      if (res.meta && res.meta.latestBalance !== null && res.meta.latestBalance !== undefined) {
        statementMetas.push(res.meta);
      }
      if (Array.isArray(res.statementMetas)) {
        statementMetas.push(...res.statementMetas);
      }
      const recs = res.records || [];
      all = all.concat(recs);
      const dates = recs.map(r => r.dateOnly).filter(Boolean).sort();
      const rangeStr = dates.length ? (dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} ~ ${dates[dates.length - 1]}`) : '';
      fileReports.push({
        name: f.name,
        status: res.isImagePdf && !recs.length ? 'image_pdf' : (recs.length ? 'ok' : 'empty'),
        count: recs.length,
        range: rangeStr,
        detail: res.isImagePdf && !recs.length ? '扫描图片版 PDF，无法直接提取文字' : (recs.length ? `读取 ${recs.length} 条净支出 · ${rangeStr}` : '未识别到有效消费行')
      });
    }
  } catch (err) {
    showToast('文件解析出错：' + (err?.message || '请确认文件未损坏'));
    return;
  }

  if (!all.length) {
    if (unsupportedMsgs.length) {
      showToast(unsupportedMsgs[0]);
    } else if (fileReports.every(r => r.status === 'cancelled')) {
      showToast('已取消解密');
    } else if (sawImagePdf) {
      showToast('检测到图片/扫描版 PDF，请在银行 App 导出文字版 PDF 或 CSV');
    } else {
      showToast('未识别到标准账单支出行，请核对文件是否包含消费明细');
    }
    return;
  }

  runSmartImportAnalysis(all, { statementMetas, fileReports, isMockDrill: false });
  showToast(`已解析 ${files.length} 个文件共 ${all.length} 条净支出，请先核对差异`);
}

function runMockMultiChannelImport() {
  runSmartImportAnalysis([
    { date: `${getTodayISO()} 08:15`, merchant: '微信乘车码 · 地铁通勤', amount: 5, amountCents: 500, payMethod: '微信零钱', dir: '支出', fileChannel: '微信支付' },
    { date: `${getTodayISO()} 11:20`, merchant: '跨行转账至工行卡(3045)', amount: 4200, amountCents: 420000, payMethod: '招商银行储蓄卡(8821)', dir: '支出', fileChannel: '储蓄卡' },
    { date: `${shiftDaysISO(-1)} 16:40`, merchant: '山姆会员商店（家庭日用）', amount: 580, amountCents: 58000, payMethod: '招商银行信用卡(6619)', dir: '支出', fileChannel: '微信支付' }
  ], {
    isMockDrill: true,
    fileReports: [{ name: '多渠道演练样本（不写正式账本）', status: 'ok', count: 3, detail: '仅供体验去重与待核对流程' }]
  });
}

// ==================== TRANSACTIONAL STAGING RESOLUTION, RESTORE & BATCH UNDO ====================
function resolveUncertain(uId, choice, rememberRule = true) {
  if (!stagingResult) return;
  const u = stagingResult.uncertain.find(x => x.id === uId);
  if (!u) return;
  let affected = 0;

  // Stage rules inside `stagingResult.pendingRules` ONLY — NEVER mutate `state.learnedRules` before `commitImportStaging()`!
  if (u.type === 'self_card') {
    stagingResult.uncertain.forEach(item => {
      if (!item.resolved && item.type === 'self_card' && item.last4 === u.last4) {
        item.resolved = choice;
        item.rememberRule = Boolean(rememberRule && choice === 'self');
        affected++;
      }
    });
    if (choice === 'self' && rememberRule && !stagingResult.pendingRules.selfCards.includes(u.last4)) {
      stagingResult.pendingRules.selfCards.push(u.last4);
    }
    showToast(choice === 'self'
      ? `已暂选尾号 (${u.last4}) 为自有卡（共 ${affected} 笔，确认入账后生效）`
      : `已将本批 ${affected} 笔尾号 (${u.last4}) 标记为普通支出`);
  } else if (u.type === 'essential_merchant') {
    stagingResult.uncertain.forEach(item => {
      if (!item.resolved && item.type === 'essential_merchant' && item.keyword === u.keyword) {
        item.resolved = choice;
        item.rememberRule = Boolean(rememberRule && choice === 'essential');
        affected++;
      }
    });
    if (choice === 'essential' && rememberRule && !stagingResult.pendingRules.essentialKws.includes(u.keyword)) {
      stagingResult.pendingRules.essentialKws.push(u.keyword);
    }
    showToast(choice === 'essential'
      ? `已暂选「${u.keyword}」为日常刚需（共 ${affected} 笔，确认入账后记住）`
      : `已将本批 ${affected} 笔「${u.keyword}」标记为普通消费`);
  } else if (u.type === 'dup_candidate') {
    u.resolved = choice; // 'merge' or 'keep_both'
    showToast(choice === 'merge' ? '已标记为同一笔消费（合并）' : '已标记为两笔独立消费（均保留）');
  } else {
    u.resolved = choice;
  }
  renderImportStaging();
  renderNav();
}

function resolveAllUncertainRecommended() {
  if (!stagingResult) return;
  let cnt = 0;
  stagingResult.uncertain.forEach(u => {
    if (u.resolved) return;
    if (u.type === 'self_card') {
      u.resolved = 'self';
      u.rememberRule = true;
      if (!stagingResult.pendingRules.selfCards.includes(u.last4)) stagingResult.pendingRules.selfCards.push(u.last4);
      cnt++;
    } else if (u.type === 'essential_merchant') {
      u.resolved = 'essential';
      u.rememberRule = true;
      if (!stagingResult.pendingRules.essentialKws.includes(u.keyword)) stagingResult.pendingRules.essentialKws.push(u.keyword);
      cnt++;
    } else if (u.type === 'dup_candidate') {
      u.resolved = 'merge';
      cnt++;
    }
  });
  renderImportStaging();
  renderNav();
  showToast(`已暂选全部 ${cnt} 项推荐处理（确认入账后保存规则）`);
}

function restoreExcludedHighlight(hiId) {
  if (!stagingResult) return;
  const idx = stagingResult.highlights.findIndex(h => h._hiId === hiId);
  if (idx === -1) return;
  const [item] = stagingResult.highlights.splice(idx, 1);
  const fullText = `${item.summary || ''} ${item.merchant || ''} ${item.peer || ''}`;
  const cat = classifyMerchant(fullText, item.peer || item.merchant);
  stagingResult.normals.unshift({ ...item, category: cat, feeling: 'neutral' });
  renderImportStaging();
  showToast(`已将「${item.merchant}」移回拟新增列表`);
}

function renderImportStaging() {
  const box = document.getElementById('importStaging');
  const undoBar = document.getElementById('lastBatchUndoBar');
  if (undoBar) {
    undoBar.classList.toggle('hidden', !lastImportSnapshot);
    if (lastImportSnapshot) {
      document.getElementById('lastBatchUndoText').textContent = `上次已入账 ${lastImportSnapshot.addedCount} 笔记录`;
    }
  }

  if (!stagingResult) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');

  const isDrill = Boolean(stagingResult.isMockDrill);
  document.getElementById('stagingDrillNotice')?.classList.toggle('hidden', !isDrill);

  const pendingUnc = stagingResult.uncertain.filter(u => !u.resolved);
  const skippedUncCount = stagingResult.uncertain.filter(u => u.resolved === 'self' || u.resolved === 'merge').length;
  const addedUncCount = stagingResult.uncertain.filter(u => u.resolved && u.resolved !== 'self' && u.resolved !== 'merge').length;
  const totalToAdd = stagingResult.normals.length + addedUncCount;

  document.getElementById('statDedup').textContent = String(stagingResult.highlights.length + skippedUncCount);
  document.getElementById('statUncertain').textContent = String(pendingUnc.length);
  document.getElementById('statFinal').textContent = String(totalToAdd);

  const commitBtn = document.getElementById('commitStagingBtn');
  if (commitBtn) {
    if (isDrill) {
      commitBtn.textContent = '结束演练预览';
    } else if (pendingUnc.length > 0) {
      commitBtn.textContent = totalToAdd > 0 ? `先记 ${totalToAdd} 笔（${pendingUnc.length} 笔留箱）` : `保留 ${pendingUnc.length} 笔待核对`;
    } else {
      commitBtn.textContent = `确认入账 ${totalToAdd} 笔`;
    }
  }

  // Per-file breakdown list
  const fileBox = document.getElementById('stagingFileSummaryList');
  if (fileBox) {
    clearChildren(fileBox);
    const reports = stagingResult.fileReports || [];
    if (reports.length > 0) {
      fileBox.classList.remove('hidden');
      reports.forEach(rep => {
        const badgeColor = rep.status === 'ok' ? 'var(--accent-sage)' : 'var(--accent-warm)';
        fileBox.appendChild(
          el('div', { className: 'row-between text-2xs', style: 'padding:6px 10px; border-radius:10px; background-color:var(--bg-card); border:1px solid var(--border-hairline);' },
            el('span', { className: 'font-medium truncate', style: 'max-width:52%;' }, rep.name),
            el('span', { style: `color:${badgeColor}; text-align:right;` }, rep.detail || `${rep.count || 0} 行`)
          )
        );
      });
    } else {
      fileBox.classList.add('hidden');
    }
  }

  // Uncertain confirmation cards (grouped cleanly, pure DOM nodes)
  const uBox = document.getElementById('uncertainBox');
  const uList = document.getElementById('uncertainList');
  clearChildren(uList);

  if (stagingResult.uncertain.length > 0) {
    uBox.classList.remove('hidden');
    const pendingGroups = [];
    const seenKeys = new Map();
    pendingUnc.forEach(u => {
      const key = u.type === 'self_card' ? `card:${u.last4}` : (u.type === 'essential_merchant' ? `kw:${u.keyword}` : `id:${u.id}`);
      if (seenKeys.has(key)) seenKeys.get(key).count++;
      else {
        const g = { rep: u, count: 1 };
        seenKeys.set(key, g);
        pendingGroups.push(g);
      }
    });

    if (pendingGroups.length >= 2) {
      uList.appendChild(
        el('div', { className: 'row-between', style: 'padding:2px 2px 4px;' },
          el('span', { className: 'text-2xs text-muted' }, `共 ${pendingGroups.length} 类待确认（同卡号点一次全部生效）`),
          el('button', {
            type: 'button',
            className: 'pill-btn btn-tactile',
            style: 'padding:4px 10px; font-size:11px; background-color:var(--accent-sage-soft); color:var(--accent-sage); border-color:transparent;',
            onClick: resolveAllUncertainRecommended
          }, '一键全部按推荐处理')
        )
      );
    }

    pendingGroups.forEach(({ rep: u, count }) => {
      const questionRow = el('div', null,
        u.question,
        count > 1 ? el('strong', { style: 'color:var(--accent-amber);' }, `（本批共 ${count} 笔，点一次全部生效）`) : null
      );
      let actionRow;
      if (u.type === 'self_card') {
        actionRow = el('div', { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:6px 12px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'self', false) }, '仅本次算内部转账'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'self', true) }, '是我的卡并记住'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'expense', false) }, '付给他人（算支出）')
        );
      } else if (u.type === 'essential_merchant') {
        actionRow = el('div', { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn-sage btn-tactile', style: 'padding:6px 12px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'essential', false) }, '仅本次算刚需'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'essential', true) }, '永久记为刚需'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'normal', false) }, '算普通消费')
        );
      } else {
        actionRow = el('div', { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:6px 12px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'merge', false) }, '同一笔（合并，保留手记心情）'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'keep_both', false) }, '两笔都留')
        );
      }
      uList.appendChild(el('div', { className: 'card card-sm stack-sm text-xs', style: 'padding:12px; border-color:var(--accent-amber);' }, questionRow, actionRow));
    });

    const resolvedCount = stagingResult.uncertain.length - pendingUnc.length;
    if (resolvedCount > 0) {
      uList.appendChild(
        el('div', { className: 'card card-sm row-between text-xs', style: 'padding:9px 12px; background-color:var(--accent-sage-soft); color:var(--accent-sage); border-color:var(--accent-sage);' },
          el('span', null, `✓ 已确认 ${resolvedCount} 笔（点确认入账后正式提交）`),
          el('button', {
            type: 'button',
            className: 'text-2xs',
            style: 'text-decoration:underline;',
            onClick: () => {
              stagingResult.uncertain.forEach(x => { x.resolved = null; x.rememberRule = false; });
              stagingResult.pendingRules = { selfCards: [], essentialKws: [] };
              renderImportStaging();
              renderNav();
            }
          }, '重选')
        )
      );
    }
  } else {
    uBox.classList.add('hidden');
  }

  // Excluded / Deduped Highlights (expandable to ALL items + 1-click restore to normals!)
  const hiContainer = document.getElementById('stagingHighlightList');
  clearChildren(hiContainer);
  const hiLimit = stagingShowAllHighlights ? stagingResult.highlights.length : 12;
  const hiShown = stagingResult.highlights.slice(0, hiLimit);
  hiShown.forEach(h => {
    hiContainer.appendChild(
      el('div', { className: 'card card-sm row-between text-xs', style: 'padding:10px 12px;' },
        el('div', { style: 'min-width:0;' },
          el('div', { className: 'font-medium truncate' }, `${h.date.slice(0, 10)} · ${h.merchant}`),
          el('div', { className: 'text-2xs', style: 'color:var(--accent-lavender);' }, h.reason)
        ),
        el('div', { className: 'row-center', style: 'flex-shrink:0;' },
          el('span', { className: 'tabular-nums text-muted' }, formatMoney(h.amountCents)),
          !isDrill ? el('button', {
            type: 'button',
            className: 'pill-btn text-2xs',
            style: 'padding:2px 8px; min-height:26px;',
            onClick: () => restoreExcludedHighlight(h._hiId)
          }, '恢复') : null
        )
      )
    );
  });
  if (stagingResult.highlights.length > 12) {
    hiContainer.appendChild(
      el('button', {
        type: 'button',
        className: 'text-2xs text-sub',
        style: 'padding:6px; text-decoration:underline dotted;',
        onClick: () => { stagingShowAllHighlights = !stagingShowAllHighlights; renderImportStaging(); }
      }, stagingShowAllHighlights ? '收起排除项列表' : `展开查看全部 ${stagingResult.highlights.length} 笔去重/非消费项`)
    );
  }

  // Normal items to be added (expandable to ALL items!)
  const normSummary = document.getElementById('stagingNormalsSummary');
  if (normSummary) normSummary.textContent = `展开查看拟新增消费明细（共 ${stagingResult.normals.length} 笔）`;
  const normContainer = document.getElementById('stagingNormalList');
  clearChildren(normContainer);
  const normLimit = stagingShowAllNormals ? stagingResult.normals.length : 30;
  stagingResult.normals.slice(0, normLimit).forEach(n => {
    const refundBadge = n.refundedCents ? `（原 ${formatMoney(n.originalAmountCents)} 退 ${formatMoney(n.refundedCents)}）` : '';
    normContainer.appendChild(
      el('div', { className: 'card card-sm row-between text-xs', style: 'padding:8px 12px;' },
        el('span', { className: 'truncate' },
          `${n.date.slice(0, 10)} · ${n.merchant}${refundBadge} `,
          el('span', { className: 'text-muted' }, `· ${n.category}`)
        ),
        el('span', { className: 'font-medium tabular-nums', style: 'flex-shrink:0;' }, formatMoney(n.amountCents))
      )
    );
  });
  if (stagingResult.normals.length > 30) {
    normContainer.appendChild(
      el('button', {
        type: 'button',
        className: 'text-2xs text-sub',
        style: 'padding:6px; text-decoration:underline dotted;',
        onClick: () => { stagingShowAllNormals = !stagingShowAllNormals; renderImportStaging(); }
      }, stagingShowAllNormals ? '收起列表' : `显示全部 ${stagingResult.normals.length} 笔消费`)
    );
  }
}

function cancelImportStaging() {
  // Discards stagingResult AND any uncommitted pendingRules cleanly!
  stagingResult = null;
  renderImportStaging();
  renderNav();
}

function commitImportStaging() {
  if (!stagingResult) return;

  // P1 #05: Mock drill MUST NEVER write into the real ledger!
  if (stagingResult.isMockDrill && !isDemoMode) {
    stagingResult = null;
    renderImportStaging();
    renderNav();
    showToast('演练预览已结束（未写入你的真实账本）');
    return;
  }

  const batchId = 'batch_' + Date.now();
  const preCommitSnapshot = structuredClone(state);
  const unresolvedUncertain = stagingResult.uncertain.filter(u => !u.resolved);
  let added = 0;

  const ok = commitMutation(s => {
    // 1) Apply explicitly remembered rules atomically with this commit
    for (const l4 of (stagingResult.pendingRules?.selfCards || [])) {
      if (!s.learnedRules.selfCardLast4s.includes(l4)) s.learnedRules.selfCardLast4s.push(l4);
    }
    for (const kw of (stagingResult.pendingRules?.essentialKws || [])) {
      if (!s.learnedRules.essentialMerchants.includes(kw)) s.learnedRules.essentialMerchants.push(kw);
    }

    // 2) Enrich existing cross-channel matched records (e.g. attach platform merchant or evidence)
    stagingResult.highlights.forEach(h => {
      if (h.matchedTxId) {
        const ex = s.transactions.find(t => t.id === h.matchedTxId);
        if (ex) {
          if (h.enrichMerchant && /快捷支付|财付通|支付宝|消费$/.test(ex.merchant || '')) {
            ex.merchant = h.enrichMerchant;
          }
          ex.evidenceCount = (ex.evidenceCount || 1) + 1;
        }
      }
    });

    // 3) Insert normal records
    stagingResult.normals.forEach((n, idx) => {
      const acc = resolveOrAutoCreateAccount(n.payMethod, n.fileChannel, s.accounts, s.learnedRules.selfCardLast4s, s.defaultAccountId);
      const cents = typeof n.amountCents === 'number' ? n.amountCents : toCents(n.amount, 0);
      s.transactions.unshift({
        id: `imp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        batchId,
        kind: 'expense',
        source: 'import',
        sourceFile: n.sourceFile || '',
        sourceTxId: n.sourceTxId || '',
        fileChannel: n.fileChannel || '',
        payMethod: n.payMethod || '',
        date: n.date,
        merchant: n.merchant,
        amountCents: cents,
        amount: centsToYuan(cents),
        originalAmountCents: n.originalAmountCents || undefined,
        refundedCents: n.refundedCents || undefined,
        category: normalizeCategory(n.category),
        accountId: acc.id,
        feeling: n.feeling || 'neutral',
        reflection: null
      });
      added++;
    });

    // 4) Insert resolved-as-expense uncertain records
    stagingResult.uncertain.forEach((u, idx) => {
      if (u.resolved === 'essential' || u.resolved === 'normal' || u.resolved === 'expense' || u.resolved === 'keep_both') {
        const acc = resolveOrAutoCreateAccount(u.rec.payMethod, u.rec.fileChannel, s.accounts, s.learnedRules.selfCardLast4s, s.defaultAccountId);
        const cents = typeof u.rec.amountCents === 'number' ? u.rec.amountCents : toCents(u.rec.amount, 0);
        const cat = u.type === 'essential_merchant'
          ? '超市便利'
          : classifyMerchant(`${u.rec.summary || ''} ${u.rec.merchant || ''}`, u.rec.peer || u.rec.merchant);
        s.transactions.unshift({
          id: `imp_u_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          batchId,
          kind: 'expense',
          source: 'import',
          sourceFile: u.rec.sourceFile || '',
          sourceTxId: u.rec.sourceTxId || '',
          fileChannel: u.rec.fileChannel || '',
          payMethod: u.rec.payMethod || '',
          date: u.rec.date,
          merchant: u.rec.merchant,
          amountCents: cents,
          amount: centsToYuan(cents),
          category: normalizeCategory(cat),
          accountId: acc.id,
          feeling: u.resolved === 'essential' ? 'essential' : 'neutral',
          reflection: null
        });
        added++;
      }
    });

    s.transactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    // 5) Scope statement reference balance strictly to the SPECIFIC bank account matching each PDF's bankLabel!
    const metas = stagingResult.statementMetas?.length
      ? stagingResult.statementMetas
      : (stagingResult.meta && stagingResult.meta.latestBalance !== null && stagingResult.meta.latestBalance !== undefined ? [stagingResult.meta] : []);

    for (const sm of metas) {
      if (!sm || sm.latestBalance === null || sm.latestBalance === undefined || !sm.bankLabel) continue;
      const targetAcc = resolveOrAutoCreateAccount(sm.bankLabel, sm.fileChannel || '储蓄卡', s.accounts, s.learnedRules.selfCardLast4s, s.defaultAccountId);
      if (targetAcc && targetAcc.type === 'liquid') {
        if (!targetAcc.lastStatementBalanceDate || !sm.latestBalanceDate || sm.latestBalanceDate >= targetAcc.lastStatementBalanceDate) {
          targetAcc.lastStatementBalance = sm.latestBalance;
          targetAcc.lastStatementBalanceDate = sm.latestBalanceDate || getTodayISO();
        }
      }
    }
  });

  if (!ok) return;

  lastImportSnapshot = { batchId, addedCount: added, prevState: preCommitSnapshot };

  // Keep any unresolved uncertain records in the workbench instead of silently dropping them!
  if (unresolvedUncertain.length > 0) {
    stagingResult = {
      isMockDrill: false,
      uncertain: unresolvedUncertain,
      highlights: [],
      normals: [],
      meta: null,
      statementMetas: [],
      fileReports: [],
      pendingRules: { selfCards: [], essentialKws: [] }
    };
  } else {
    stagingResult = null;
  }

  renderImportStaging();
  renderAll();
  if (unresolvedUncertain.length === 0) switchTab('ledger');
  showToast(
    unresolvedUncertain.length > 0
      ? `已先入账 ${added} 笔，另 ${unresolvedUncertain.length} 笔留箱待核对`
      : `已入账 ${added} 笔消费 ✓`,
    added > 0 ? '撤销整批' : null,
    added > 0 ? () => undoLastImportBatch() : null
  );
}

function undoLastImportBatch() {
  if (!lastImportSnapshot || !lastImportSnapshot.prevState) return;
  const restored = structuredClone(lastImportSnapshot.prevState);
  if (!saveState(restored)) return;
  state = restored;
  lastImportSnapshot = null;
  renderImportStaging();
  renderAll();
  showToast('已完整撤销上次导入批次 ✓');
}

function renderMemoryChips() {
  const chips = [];
  state.learnedRules.selfCardLast4s.forEach(l4 => chips.push({
    label: `自有卡尾号 (${l4})`,
    remove: () => commitMutation(s => { s.learnedRules.selfCardLast4s = s.learnedRules.selfCardLast4s.filter(x => x !== l4); })
  }));
  state.learnedRules.essentialMerchants.forEach(kw => chips.push({
    label: `「${kw}」→ 刚需`,
    remove: () => commitMutation(s => { s.learnedRules.essentialMerchants = s.learnedRules.essentialMerchants.filter(x => x !== kw); })
  }));
  const thCents = state.guardThresholdCents || 15000;
  state.learnedRules.guardCategories.forEach(g => chips.push({
    label: `「${normalizeCategory(g.category)}」≥${formatMoney(thCents, { trimZeroCents: true })} 轻提醒`,
    remove: () => commitMutation(s => { s.learnedRules.guardCategories = s.learnedRules.guardCategories.filter(x => normalizeCategory(x.category) !== normalizeCategory(g.category)); })
  }));

  document.getElementById('memoryCountBadge').textContent = `${chips.length} 条记忆`;
  const box = document.getElementById('memoryChips');
  clearChildren(box);
  chips.forEach(c => {
    box.appendChild(
      el('span', { className: 'pill-btn', style: 'background-color:var(--bg-subtle); color:var(--text-sub);' },
        c.label,
        el('button', {
          type: 'button',
          style: 'opacity:0.75; padding:0 4px;',
          'aria-label': `移除规则 ${c.label}`,
          onClick: () => { if (c.remove()) { renderMemoryChips(); previewQuickParse(); } }
        }, '✕')
      )
    );
  });
}

// ==================== STRICT SCHEMA BACKUP, ENCRYPTED EXPORT & ROLLBACK ====================
function validateBackupObject(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: '备份文件不是有效的 JSON 对象' };
  }
  if (!Array.isArray(parsed.accounts) || parsed.accounts.length === 0) {
    return { ok: false, reason: '备份缺少有效账户列表（至少需包含 1 个账户）' };
  }
  if (!Array.isArray(parsed.transactions)) {
    return { ok: false, reason: '备份缺少交易记录数组' };
  }
  // Require core settings fields so partial stubs like `{accounts:[], transactions:[], onboarded:true}` never pass!
  if (typeof parsed.baselineIncome !== 'number' && typeof parsed.baselineIncomeCents !== 'number') {
    return { ok: false, reason: '备份缺少预算基线配置字段' };
  }
  if (typeof parsed.payday !== 'number' || !Number.isFinite(parsed.payday) || parsed.payday < 1 || parsed.payday > 31) {
    return { ok: false, reason: '备份中的发薪日字段无效' };
  }
  if (!parsed.learnedRules || typeof parsed.learnedRules !== 'object') {
    return { ok: false, reason: '备份缺少本地规则结构' };
  }

  const accIds = new Set();
  for (const a of parsed.accounts) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id.trim() || typeof a.name !== 'string' || !a.name.trim()) {
      return { ok: false, reason: '账户条目缺少 ID 或名称' };
    }
    if (a.type !== 'liquid' && a.type !== 'credit') {
      return { ok: false, reason: `账户「${a.name}」类型无效` };
    }
    if (accIds.has(a.id)) return { ok: false, reason: `账户 ID「${a.id}」重复` };
    accIds.add(a.id);
  }

  const txIds = new Set();
  for (const t of parsed.transactions) {
    if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !t.id.trim()) {
      return { ok: false, reason: '存在缺少唯一 ID 的交易记录' };
    }
    if (txIds.has(t.id)) return { ok: false, reason: `交易 ID「${t.id}」重复` };
    txIds.add(t.id);

    if (!['expense', 'transfer', 'income'].includes(t.kind)) {
      return { ok: false, reason: `交易「${t.id}」类型无效` };
    }
    const cents = typeof t.amountCents === 'number' ? t.amountCents : toCents(t.amount, -1);
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_SAFE_CENTS) {
      return { ok: false, reason: `交易「${t.id}」金额无效` };
    }
    const dt = normalizeBillDateTime(t.date);
    if (!dt) return { ok: false, reason: `交易「${t.id}」日期格式无效` };

    if (t.kind === 'transfer') {
      if (!accIds.has(t.fromAccountId) || !accIds.has(t.toAccountId) || t.fromAccountId === t.toAccountId) {
        return { ok: false, reason: `转账「${t.id}」关联的账户无效` };
      }
    } else {
      if (!accIds.has(t.accountId)) {
        return { ok: false, reason: `交易「${t.id}」关联的账户不存在` };
      }
    }
  }

  if (parsed.fixedBills !== undefined) {
    if (!Array.isArray(parsed.fixedBills)) return { ok: false, reason: '固定账单格式无效' };
    for (const f of parsed.fixedBills) {
      if (!f || typeof f.id !== 'string' || !['monthly', 'yearly'].includes(f.cycle)) {
        return { ok: false, reason: '固定账单条目字段缺失或周期无效' };
      }
    }
  }

  return { ok: true };
}

function exportBackupJSON() {
  const payload = structuredClone(state);
  payload.exportedAt = getNowLocalISO();
  payload.schemaVersion = SCHEMA_VERSION;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ghost-ledger-backup-${getTodayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已导出明文 JSON 备份（含敏感账目，请妥善保管）');
}

async function deriveBackupCryptoKey(password, saltU8) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltU8, iterations: 120000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bytesToBase64(u8) {
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}
function base64ToBytes(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

async function exportEncryptedBackupJSON() {
  if (!window.crypto?.subtle) {
    showToast('当前环境不支持 Web Crypto 加密，请使用常规 JSON 导出');
    return;
  }
  const pw = await promptFilePassword('设置备份加密密码', 'backup', false);
  if (!pw) return;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupCryptoKey(pw, salt);
  const plainBytes = new TextEncoder().encode(JSON.stringify({ ...state, schemaVersion: SCHEMA_VERSION }));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
  const wrapper = {
    ghostLedgerEncryptedBackup: true,
    version: 1,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    cipher: bytesToBase64(new Uint8Array(cipherBuf))
  };
  const blob = new Blob([JSON.stringify(wrapper, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ghost-ledger-encrypted-${getTodayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已导出 AES-GCM 加密备份 ✓');
}

function hasPreRestoreSnapshot() {
  try { return Boolean(localStorage.getItem(PRE_RESTORE_SNAPSHOT_KEY)); } catch (e) { return false; }
}

function rollbackLastRestore() {
  try {
    const snap = localStorage.getItem(PRE_RESTORE_SNAPSHOT_KEY);
    if (!snap) { showToast('没有可回滚的恢复快照'); return; }
    const parsed = normalizeStateInPlace(JSON.parse(snap));
    if (!saveState(parsed)) return;
    state = parsed;
    localStorage.removeItem(PRE_RESTORE_SNAPSHOT_KEY);
    renderAll();
    showToast('已回滚到恢复前的原账本 ✓');
  } catch (e) {
    showToast('回滚快照读取失败');
  }
}

function importBackupJSON(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      let parsed = JSON.parse(String(reader.result || ''));
      if (parsed && parsed.ghostLedgerEncryptedBackup) {
        const pw = await promptFilePassword(file.name, 'backup', false);
        if (!pw) { showToast('已取消恢复加密备份'); return; }
        const key = await deriveBackupCryptoKey(pw, base64ToBytes(parsed.salt));
        const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(parsed.iv) }, key, base64ToBytes(parsed.cipher));
        parsed = JSON.parse(new TextDecoder('utf-8').decode(plainBuf));
      }

      const check = validateBackupObject(parsed);
      if (!check.ok) {
        showToast(`解析备份文件失败：${check.reason}（原账本未改动）`);
        return;
      }

      // Sandbox trial calculation BEFORE touching current `state` or `localStorage`!
      const candidate = normalizeStateInPlace(structuredClone(parsed));

      // Save rollback snapshot of current real ledger first
      const prevRaw = localStorage.getItem(STORAGE_KEY) || JSON.stringify(state);
      openModalWithNodes([
        el('div', { className: 'row-between' },
          el('span', { className: 'text-sm font-semibold' }, '确认从备份恢复？'),
          el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
        ),
        el('div', { className: 'subtle-row stack-sm text-xs' },
          el('div', null, `备份包含：${candidate.accounts.length} 个账户 · ${candidate.transactions.length} 笔记录`),
          el('div', { className: 'text-muted' }, `当前账本：${state.accounts.length} 个账户 · ${state.transactions.length} 笔记录（将自动保存快照供一键回滚）`)
        ),
        el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
          el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
          el('button', {
            id: 'confirmBackupRestoreBtn',
            type: 'button',
            className: 'btn-sage btn-tactile',
            onClick: () => {
              if (isDemoMode) { isDemoMode = false; updateDemoBanner(); }
              try { localStorage.setItem(PRE_RESTORE_SNAPSHOT_KEY, prevRaw); } catch (err) {}
              if (!saveState(candidate)) return;
              state = candidate;
              closeModal();
              renderAll();
              showToast('已从备份成功恢复数据 ✓', '回滚', () => rollbackLastRestore());
            }
          }, '确认替换并保留快照')
        )
      ]);
    } catch (err) {
      showToast('解析备份文件失败（原账本完好未变）');
    }
  };
  reader.readAsText(file);
  if (e.target) e.target.value = '';
}

// ==================== MODALS (PLAN, TRANSFER, PAY BILL, RECONCILE, EDIT ACCOUNT, EDIT TX) ====================
function openPlanModal() {
  const bInp = el('input', { id: 'mBase', type: 'number', min: '0', step: '0.01', value: String(state.baselineIncome), className: 'input-box font-semibold tabular-nums' });
  const sInp = el('input', { id: 'mSave', type: 'number', min: '0', step: '0.01', value: String(state.savingsGoal), className: 'input-box font-semibold tabular-nums', style: 'color:var(--accent-sage);' });
  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, '本月基线 & 存钱目标'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'stack-sm text-xs' },
      el('label', { className: 'text-sub' }, '本月实际到账基线（元）'),
      bInp,
      el('label', { style: 'color:var(--accent-sage);' }, '每月计划存下（元）'),
      sInp
    ),
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
      el('button', {
        type: 'button',
        className: 'btn-primary btn-tactile',
        onClick: () => {
          const bc = parseDecimalToCentsStrict(bInp.value, false);
          const sc = parseDecimalToCentsStrict(sInp.value, false);
          if (bc.cents === null || sc.cents === null) { showToast('请输入有效金额（最多两位小数）'); return; }
          if (commitMutation(s => {
            s.budgetConfigured = bc.cents > 0;
            if (bc.cents > 0) { s.baselineIncomeCents = bc.cents; s.baselineIncome = centsToYuan(bc.cents); }
            s.savingsGoalCents = sc.cents; s.savingsGoal = centsToYuan(sc.cents);
          })) {
            renderAll();
            closeModal();
            showToast('安心额度计划已更新 ✓');
          }
        }
      }, '保存')
    )
  ]);
}

function openTransferModal(presetToId = null, presetAmt = '') {
  const liquids = state.accounts.filter(a => a.enabled && !a.archived && a.type === 'liquid');
  const allAccs = state.accounts.filter(a => a.enabled && !a.archived);
  if (allAccs.length < 2) {
    showToast('当前仅启用 1 个账户，请先在设置中启用目标账户或信用卡');
    switchTab('settings');
    return;
  }
  const fromList = liquids.length > 0 ? liquids : allAccs;
  const defaultTo = presetToId || (allAccs.find(a => a.id !== fromList[0]?.id)?.id || allAccs[0]?.id);
  const trFrom = el('select', { id: 'trFrom', className: 'input-box', style: 'flex:1;' },
    fromList.map(a => el('option', { value: a.id }, getAccLabel(a)))
  );
  const trTo = el('select', { id: 'trTo', className: 'input-box', style: 'flex:1;' },
    allAccs.map(a => el('option', { value: a.id, selected: a.id === defaultTo }, getAccLabel(a)))
  );
  const trAmt = el('input', { id: 'trAmt', type: 'number', min: '0.01', step: '0.01', value: presetAmt, placeholder: '输入金额', className: 'input-box font-semibold tabular-nums' });

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, presetToId ? '还信用卡（内部转账）' : '记一笔本人账户互转'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'text-xs text-sub' }, '只同步调整两边余额/待还，绝不重复计入本月消费。'),
    el('div', { className: 'row-center' }, trFrom, el('span', null, '→'), trTo),
    trAmt,
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
      el('button', { type: 'button', className: 'btn-sage btn-tactile', onClick: submitTransferModal }, '确认')
    )
  ]);
}

function submitTransferModal() {
  const f = document.getElementById('trFrom')?.value;
  const t = document.getElementById('trTo')?.value;
  const parsed = parseDecimalToCentsStrict(document.getElementById('trAmt')?.value || '', false);
  if (!f || !t || f === t || parsed.cents === null || parsed.cents <= 0) {
    showToast('请选择两个不同的账户并输入有效金额');
    return;
  }
  const toAcc = state.accounts.find(a => a.id === t);
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const txId = 'tr_' + Date.now();
  if (commitMutation(s => {
    s.transactions.unshift({
      id: txId,
      kind: 'transfer',
      source: 'manual',
      date: `${getTodayISO()} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
      createdAtAfterReconcile: getNowLocalISO(),
      merchant: toAcc?.type === 'credit' ? `还${getAccLabel(toAcc)}` : '账户间内部转账',
      amountCents: parsed.cents,
      amount: centsToYuan(parsed.cents),
      fromAccountId: f,
      toAccountId: t
    });
  })) {
    renderAll();
    closeModal();
    showToast('转账已记录，净资产守恒且不计消费 ✓', '撤销', () => undoTransactionById(txId));
  }
}

function openPayBillModal(billId) {
  const b = state.fixedBills.find(x => x.id === billId);
  if (!b) return;
  const utilInp = el('input', {
    id: 'actualUtilInput',
    type: 'number',
    min: '0',
    step: '0.01',
    value: String(b.utilityReserve || 0),
    className: 'input-box font-semibold tabular-nums'
  });
  const accSel = el('select', { id: 'payBillAccSel', className: 'input-box' },
    state.accounts.filter(a => a.enabled && !a.archived).map(a => el('option', { value: a.id, selected: a.id === state.defaultAccountId }, getAccLabel(a)))
  );

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, `确认已交 · ${b.name}`),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'subtle-row row-between text-xs' },
      el('span', { className: 'text-sub' }, '固定金额'),
      el('span', { className: 'font-semibold tabular-nums' }, formatMoney(b.amountCents))
    ),
    el('div', { className: 'stack-sm text-xs' },
      el('label', { className: 'text-sub' }, `本月实际水电/附加费（原预留 ${formatMoney(b.utilityReserveCents)}）`),
      utilInp,
      el('label', { className: 'text-sub' }, '扣款账户（同时生成一笔关联流水，不会双扣预算）'),
      accSel
    ),
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '稍后'),
      el('button', {
        type: 'button',
        className: 'btn-sage btn-tactile',
        onClick: () => {
          const uParsed = parseDecimalToCentsStrict(utilInp.value || '0', false);
          if (uParsed.cents === null) { showToast('请输入有效水电金额'); return; }
          const monthKey = getTodayISO().slice(0, 7);
          const totalActualCents = b.amountCents + uParsed.cents;
          const chosenAccId = accSel.value || state.defaultAccountId;
          const now = new Date();
          const pad = n => String(n).padStart(2, '0');

          if (commitMutation(s => {
            const target = s.fixedBills.find(x => x.id === b.id);
            if (!target) return;
            target.utilityReserveCents = uParsed.cents;
            target.utilityReserve = centsToYuan(uParsed.cents);
            if (!target.paidMonths) target.paidMonths = {};

            // Check if this month already has a matching rent transaction; if not, create linked expense once!
            const monthExps = s.transactions.filter(t => t.kind === 'expense' && (t.date || '').startsWith(monthKey));
            const existingMatch = monthExps.find(tx => doesTxMatchFixedBill(tx, target));
            let txId = existingMatch?.id || null;
            if (!existingMatch && totalActualCents > 0) {
              txId = 'fix_' + Date.now();
              s.transactions.unshift({
                id: txId,
                linkedFixedId: target.id,
                kind: 'expense',
                source: 'manual',
                date: `${getTodayISO()} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
                createdAtAfterReconcile: getNowLocalISO(),
                merchant: target.name,
                amountCents: totalActualCents,
                amount: centsToYuan(totalActualCents),
                category: '居家通讯',
                accountId: chosenAccId,
                feeling: 'essential',
                reflection: null
              });
            }
            target.paidMonths[monthKey] = { paidAt: getTodayISO(), actualCents: totalActualCents, txId };
          })) {
            renderAll();
            closeModal();
            showGhostBubble('交租搞定，账与预算也对齐啦 ✓');
          }
        }
      }, '标记已交并入账')
    )
  ]);
}

function openReconcileModal(accId) {
  const m = getMetrics();
  const acc = [...m.liquidAccounts, ...m.creditAccounts].find(a => a.id === accId);
  if (!acc) return;
  const isCredit = acc.type === 'credit';
  const realInp = el('input', {
    id: 'realBalInput',
    type: 'number',
    step: '0.01',
    placeholder: isCredit ? '输入银行App当前未还账单（溢缴款可填负数）' : '输入手机里当前真实余额',
    className: 'input-box font-semibold tabular-nums'
  });

  const refBtn = (!isCredit && acc.lastStatementBalance != null)
    ? el('button', {
        type: 'button',
        className: 'pill-btn text-2xs',
        style: 'background-color:var(--accent-lavender-soft); color:var(--accent-lavender); border-color:transparent; align-self:flex-start;',
        onClick: () => { realInp.value = Number(acc.lastStatementBalance).toFixed(2); }
      }, `填入流水最新参考余额 ¥${Number(acc.lastStatementBalance).toFixed(2)}${acc.lastStatementBalanceDate ? ` (${acc.lastStatementBalanceDate})` : ''}`)
    : null;

  const statusText = acc.isCalibrated
    ? (isCredit && acc.surplusCents > 0 ? `溢缴款 +${formatMoney(acc.surplusCents)}` : formatMoney(acc.currentValueCents))
    : '尚未设置初始余额';

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, `核对余额 · ${getAccLabel(acc)}`),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'subtle-row row-between text-xs' },
      el('span', { className: 'text-sub' }, isCredit ? '当前系统记录待还' : '当前系统记录余额'),
      el('span', { className: 'font-semibold tabular-nums' }, statusText)
    ),
    el('div', { className: 'text-2xs text-muted' }, '核对后会生成当前时间快照：之后补导更早日期的历史旧账，不会重复倒扣你已核对好的当前余额。'),
    refBtn,
    realInp,
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
      el('button', {
        type: 'button',
        className: 'btn-sage btn-tactile',
        onClick: () => applyReconcile(acc.id, acc.currentValue, isCredit)
      }, '确认对齐')
    )
  ]);
}

function applyReconcile(accId, _calcIgnored, isCreditParam) {
  const raw = document.getElementById('realBalInput')?.value ?? '';
  const parsed = parseDecimalToCentsStrict(raw, true);
  if (parsed.cents === null) {
    showToast('请输入有效的真实金额（最多两位小数）');
    return;
  }
  const snapTime = getNowLocalISO();
  if (commitMutation(s => {
    const acc = s.accounts.find(a => a.id === accId);
    if (!acc) return;
    const isCred = isCreditParam !== undefined ? Boolean(isCreditParam) : acc.type === 'credit';
    if (isCred) {
      acc.reconciledDebtCents = parsed.cents;
      acc.initialDebtCents = parsed.cents;
      acc.initialDebt = centsToYuan(parsed.cents);
    } else {
      acc.reconciledBalanceCents = parsed.cents;
      acc.initialBalanceCents = parsed.cents;
      acc.initialBalance = centsToYuan(parsed.cents);
    }
    acc.reconciledAt = snapTime;
    acc.verifiedAt = `已核对 ${snapTime.slice(5, 10)}`;
  })) {
    renderAll();
    closeModal();
    showToast('余额已生成快照对齐，后续补旧账不重复倒扣 ✓');
  }
}

function openEditAccountModal(id) {
  const a = state.accounts.find(x => x.id === id);
  if (!a) return;
  const nameInp = el('input', { id: 'edAccName', type: 'text', value: a.name, className: 'input-box' });
  const l4Inp = el('input', { id: 'edAccLast4', type: 'text', maxlength: '4', value: a.last4 || '', className: 'input-box tabular-nums' });
  const dueInp = a.type === 'credit'
    ? el('input', { id: 'edAccDueDay', type: 'number', min: '1', max: '31', value: String(a.dueDay || 22), className: 'input-box tabular-nums' })
    : null;
  const bindInp = a.type === 'credit'
    ? el('input', { id: 'edAccBind', type: 'text', value: a.bindNote || '', className: 'input-box' })
    : null;

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, `编辑账户 · ${getAccLabel(a)}`),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'stack-sm text-xs' },
      el('label', { className: 'text-sub' }, '账户名称'),
      nameInp,
      el('div', { className: 'grid-2-fixed' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '卡尾号(4位)'), l4Inp),
        a.type === 'credit'
          ? el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { style: 'color:var(--accent-amber);' }, '还款日(号)'), dueInp)
          : el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '类型'), el('div', { className: 'input-box text-muted' }, '流动资产'))
      ),
      a.type === 'credit' ? el('label', { className: 'text-sub' }, '绑卡备注（如：微信默认绑卡）') : null,
      bindInp
    ),
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
      el('button', { type: 'button', className: 'btn-primary btn-tactile', onClick: () => saveEditAccountModal(a.id) }, '保存')
    )
  ]);
}

function saveEditAccountModal(id) {
  const n = (document.getElementById('edAccName')?.value || '').trim();
  const l4 = (document.getElementById('edAccLast4')?.value || '').replace(/\D/g, '').slice(0, 4);
  if (!n) { showToast('账户名称不能为空'); return; }
  if (commitMutation(s => {
    const a = s.accounts.find(x => x.id === id);
    if (!a) return;
    a.name = n;
    a.last4 = l4;
    if (a.type === 'credit') {
      const d = parseInt(document.getElementById('edAccDueDay')?.value, 10);
      if (d >= 1 && d <= 31) a.dueDay = d;
      a.bindNote = (document.getElementById('edAccBind')?.value || '').trim();
    }
    if (l4 && !s.learnedRules.selfCardLast4s.includes(l4)) s.learnedRules.selfCardLast4s.push(l4);
  })) {
    renderAll();
    closeModal();
    showToast('账户已更新 ✓');
  }
}

function openEditTxModal(txId) {
  const tx = state.transactions.find(t => t.id === txId);
  if (!tx) return;
  const isTr = tx.kind === 'transfer';
  const mInp = el('input', { type: 'text', value: tx.merchant || '', className: 'input-box' });
  const amtInp = el('input', { type: 'number', min: '0.01', step: '0.01', value: centsToYuan(txCents(tx)).toFixed(2), className: 'input-box tabular-nums font-semibold' });
  const dateInp = el('input', { type: 'date', value: (tx.date || getTodayISO()).slice(0, 10), className: 'input-box tabular-nums' });

  const activeAccounts = state.accounts.filter(a => !a.archived || a.id === tx.accountId || a.id === tx.fromAccountId || a.id === tx.toAccountId);
  const accSel = !isTr ? el('select', { className: 'input-box' },
    activeAccounts.map(a => el('option', { value: a.id, selected: a.id === tx.accountId }, getAccLabel(a)))
  ) : null;
  const catSel = !isTr ? el('select', { className: 'input-box' },
    ALL_CATEGORIES.map(c => el('option', { value: c, selected: c === normalizeCategory(tx.category) }, c))
  ) : null;
  const feelSel = !isTr ? el('select', { className: 'input-box' },
    FEELINGS.map(f => el('option', { value: f.id, selected: f.id === (tx.feeling || 'neutral') }, f.label))
  ) : null;

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, isTr ? '编辑内部转账' : '编辑账单记录'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'stack-sm text-xs' },
      el('label', { className: 'text-sub' }, '名称 / 商户'),
      mInp,
      el('div', { className: 'grid-2-fixed' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '金额（元）'), amtInp),
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '日期'), dateInp)
      ),
      !isTr ? el('div', { className: 'grid-2-fixed' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '账户'), accSel),
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '分类'), catSel)
      ) : null,
      !isTr ? el('label', { className: 'text-sub' }, '当时体感') : null,
      feelSel
    ),
    el('div', { className: 'row-between', style: 'padding-top:4px;' },
      el('button', {
        type: 'button',
        className: 'btn-ghost',
        style: 'color:var(--accent-warm); border-color:var(--accent-warm-soft);',
        onClick: () => { closeModal(); deleteTx(tx.id); }
      }, '删除此笔'),
      el('div', { className: 'row-center' },
        el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
        el('button', {
          type: 'button',
          className: 'btn-primary btn-tactile',
          onClick: () => {
            const pAmt = parseDecimalToCentsStrict(amtInp.value, false);
            const dt = normalizeBillDateTime(dateInp.value);
            if (pAmt.cents === null || pAmt.cents <= 0 || !dt) {
              showToast('请检查金额（最多两位小数）与日期是否有效');
              return;
            }
            const oldTime = (tx.date || '').length > 10 ? tx.date.slice(11) : '';
            if (commitMutation(s => {
              const target = s.transactions.find(x => x.id === tx.id);
              if (!target) return;
              target.merchant = mInp.value.trim() || target.merchant;
              target.amountCents = pAmt.cents;
              target.amount = centsToYuan(pAmt.cents);
              target.date = oldTime ? `${dt.dateOnly} ${oldTime}` : dt.dateOnly;
              if (!isTr) {
                target.accountId = accSel.value;
                target.category = catSel.value;
                target.feeling = feelSel.value;
              }
              s.transactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            })) {
              renderAll();
              closeModal();
              showToast('记录已修改 ✓');
            }
          }
        }, '保存修改')
      )
    )
  ]);
}

// ==================== RENDER ALL ====================
function renderAll() {
  normalizeStateInPlace(state);
  updateDemoBanner();

  const bgColor = state.theme === 'light' ? '#EFEBF5' : '#15141B';
  document.documentElement.style.backgroundColor = bgColor;
  document.body.style.backgroundColor = bgColor;
  document.getElementById('app').setAttribute('data-theme', state.theme);
  document.getElementById('themeIcon').textContent = state.theme === 'light' ? '☾' : '☀';
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', bgColor);

  const ob = document.getElementById('onboardingView');
  const shell = document.getElementById('mainShell');
  if (!state.onboarded || isOnboardingReplay) {
    ob.classList.remove('hidden');
    shell.classList.add('hidden');
    renderOnboarding();
    return;
  }
  ob.classList.add('hidden');
  shell.classList.remove('hidden');
  renderNav();
  renderHome();
  renderLedger();
  renderMemoryChips();
  renderReports();
  renderSettings();
}

function toggleTheme() {
  if (commitMutation(s => { s.theme = s.theme === 'light' ? 'dark' : 'light'; })) {
    renderAll();
  }
}

function switchTab(tab) {
  currentTab = tab;
  ['home', 'ledger', 'bills', 'report', 'settings'].forEach(t => {
    document.getElementById('tab-' + t)?.classList.toggle('hidden', t !== tab);
  });
  document.getElementById('floatingInputBar')?.classList.toggle('hidden', tab !== 'home');
  renderNav();
  if (tab === 'report') renderReports();
  if (tab === 'settings') renderSettings();
  if (tab === 'bills') renderImportStaging();
}

function renderNav() {
  document.querySelectorAll('.nav-pill[data-tab]').forEach(btn => {
    const on = btn.getAttribute('data-tab') === currentTab;
    btn.style.backgroundColor = on ? 'var(--accent-lavender-soft)' : 'transparent';
    btn.style.color = on ? 'var(--accent-lavender)' : 'var(--text-sub)';
  });
  const hasPending = Boolean(stagingResult && stagingResult.uncertain && stagingResult.uncertain.some(u => !u.resolved));
  document.getElementById('navSyncDot')?.classList.toggle('hidden', !hasPending);
}

function renderHome() {
  const m = getMetrics();
  const { skin, badge } = resolveActiveGhostSkin();
  const ghostWrap = document.getElementById('homeGhostArt');
  clearChildren(ghostWrap);
  ghostWrap.appendChild(createGhostSVGElement(skin, 134));
  document.getElementById('ghostBadgeLabel').textContent = badge;

  const titleEl = document.getElementById('homeDisposableTitle');
  if (state.budgetConfigured === false) {
    if (titleEl) titleEl.textContent = '本月已记录支出（点击数字可设月预算）';
    document.getElementById('homeDisposable').textContent = formatMoney(m.spentTotalCents);
  } else {
    if (titleEl) titleEl.textContent = '本月真实可支配（按已记录估算 · 已锁存钱目标）';
    document.getElementById('homeDisposable').textContent = formatMoney(m.disposableCents, { trimZeroCents: Math.abs(m.disposableCents) % 100 === 0 });
  }

  document.getElementById('homeSavingsMini').textContent = formatMoney(state.savingsGoalCents, { trimZeroCents: true });
  document.getElementById('homePaydayCountdown').textContent = m.isPaydayToday ? '🎉 今天是发薪日！' : `距发薪日 ${m.daysToPayday} 天`;

  // Bill coverage date hint
  const covEl = document.getElementById('homeCoverageHint');
  if (covEl) {
    const importedDates = state.transactions.filter(t => t.source === 'import').map(t => (t.date || '').slice(0, 10)).filter(Boolean).sort();
    if (importedDates.length > 0) {
      covEl.textContent = `最近导账单覆盖至 ${importedDates[importedDates.length - 1]}`;
    } else if (state.transactions.length > 0) {
      covEl.textContent = '当前仅含随手记，漏记消费可随时去「账单箱」补齐';
    } else {
      covEl.textContent = '';
    }
  }

  const defAcc = state.accounts.find(a => a.id === state.defaultAccountId && !a.archived);
  document.getElementById('quickInput').placeholder = `默认 ${getAccLabel(defAcc)}，如：2杯拿铁 39元`;

  document.getElementById('todaySafeLabel').textContent = `${formatMoney(m.dailySafeCents, { trimZeroCents: true })} / 天`;
  document.getElementById('todaySpentVal').textContent = formatMoney(m.todaySpentCents);
  const pct = m.dailySafeCents > 0 ? Math.min(100, (m.todaySpentCents / m.dailySafeCents) * 100) : (m.todaySpentCents > 0 ? 100 : 4);
  const bar = document.getElementById('todayPaceBar');
  bar.style.width = Math.max(4, pct) + '%';
  bar.style.backgroundColor = m.todaySpentCents > m.dailySafeCents ? 'var(--accent-warm)' : 'var(--accent-sage)';
  document.getElementById('todayStatusHint').textContent = state.budgetConfigured === false
    ? '暂未设预算上限'
    : (m.todaySpentCents > m.dailySafeCents
        ? `超今日上限 ${formatMoney(m.todaySpentCents - m.dailySafeCents)}`
        : `今日还剩 ${formatMoney(Math.max(0, m.dailySafeCents - m.todaySpentCents))}`);

  const latest = state.transactions[0];
  const latestBox = document.getElementById('latestTxBox');
  clearChildren(latestBox);
  if (latest) {
    if (latest.kind === 'transfer') {
      latestBox.appendChild(
        el('div', { className: 'row-between text-sm font-medium' },
          el('span', { className: 'truncate' }, `⇄ ${latest.merchant}`),
          el('span', { className: 'tabular-nums' }, formatMoney(txCents(latest)))
        )
      );
      latestBox.appendChild(el('div', { className: 'text-2xs text-muted' }, '内部流转 · 不计消费'));
    } else {
      const acc = state.accounts.find(a => a.id === latest.accountId);
      const f = FEELINGS.find(x => x.id === latest.feeling) || FEELINGS[0];
      latestBox.appendChild(
        el('div', { className: 'row-between text-sm font-medium' },
          el('span', { className: 'truncate' }, latest.merchant),
          el('span', { className: 'tabular-nums' }, `-${formatMoney(txCents(latest))}`)
        )
      );
      latestBox.appendChild(
        el('div', { className: 'text-2xs text-muted' },
          `${getAccLabel(acc)} · `,
          el('span', { style: `color:${f.color}` }, f.label)
        )
      );
    }
  } else {
    latestBox.appendChild(el('div', { className: 'text-xs text-muted' }, '还没有记录，记一笔或去账单箱导入吧'));
  }

  const remCard = document.getElementById('upcomingReminderCard');
  if (m.upcoming) {
    remCard.classList.remove('hidden');
    document.getElementById('upcomingTitle').textContent = `${m.upcoming.daysUntil === 0 ? '今天到期' : m.upcoming.daysUntil + ' 天后'} · ${m.upcoming.title}`;
    const actBtn = document.getElementById('upcomingActionBtn');
    if (m.upcoming.type === 'credit') {
      document.getElementById('upcomingSub').textContent = `当前本期应还 ${formatMoney(m.upcoming.amountCents)}`;
      actBtn.textContent = '一键还款';
      actBtn.onclick = () => openTransferModal(m.upcoming.id, centsToYuan(m.upcoming.amountCents).toFixed(2));
    } else {
      document.getElementById('upcomingSub').textContent = m.upcoming.utilityReserveCents
        ? `固定 ${formatMoney(m.upcoming.amountCents)} + 水电预留 ${formatMoney(m.upcoming.utilityReserveCents)}`
        : `预计 ${formatMoney(m.upcoming.amountCents)}`;
      actBtn.textContent = '已交 / 补录';
      actBtn.onclick = () => openPayBillModal(m.upcoming.id);
    }
  } else {
    remCard.classList.add('hidden');
  }
}

// ==================== LEDGER, SEARCH, PAGINATION & UNDOABLE DELETE ====================
function renderLedger() {
  const m = getMetrics();
  document.getElementById('netAssetsVal').textContent = m.calibratedCount > 0 ? formatMoney(m.netAssetsCents) : '待核对设置';
  document.getElementById('liquidTotalVal').textContent = m.calibratedCount > 0 ? formatMoney(m.liquidTotalCents) : '未设置余额';
  document.getElementById('creditTotalVal').textContent = `待还 ${formatMoney(m.creditTotalCents)}`;

  const liqGrid = document.getElementById('liquidAccountGrid');
  clearChildren(liqGrid);
  m.liquidAccounts.forEach(acc => {
    const reconcileText = acc.isCalibrated
      ? '核对最新余额 →'
      : (acc.lastStatementBalance != null ? `核对（流水参考 ¥${Number(acc.lastStatementBalance).toFixed(2)}）→` : '设置真实余额 →');
    liqGrid.appendChild(
      el('div', { className: 'card card-sm stack-sm', style: 'padding:15px;' },
        el('div', { className: 'row-between text-xs' },
          el('span', { className: 'text-sub truncate' }, getAccLabel(acc)),
          el('span', { style: `color:${acc.verifiedAt ? 'var(--accent-sage)' : 'var(--text-muted)'}; flex-shrink:0;` }, acc.verifiedAt || '待核对')
        ),
        el('div', { className: 'num-md tabular-nums', style: `color:${acc.isCalibrated ? 'var(--text-main)' : 'var(--text-muted)'};` },
          acc.isCalibrated ? formatMoney(acc.currentValueCents) : '待设置余额'
        ),
        el('button', {
          type: 'button',
          className: 'text-xs font-medium',
          style: 'text-align:left; color:var(--accent-lavender); min-height:28px;',
          onClick: () => openReconcileModal(acc.id)
        }, reconcileText)
      )
    );
  });

  document.getElementById('creditSection').classList.toggle('hidden', m.creditAccounts.length === 0);
  const credGrid = document.getElementById('creditAccountGrid');
  clearChildren(credGrid);
  m.creditAccounts.forEach(acc => {
    const valLabel = !acc.isCalibrated
      ? '待核对账单'
      : (acc.surplusCents > 0 ? `溢缴款 +${formatMoney(acc.surplusCents)}` : `待还 ${formatMoney(acc.currentValueCents)}`);
    credGrid.appendChild(
      el('div', { className: 'card card-sm stack-sm', style: 'padding:15px;' },
        el('div', { className: 'row-between text-xs' },
          el('span', { className: 'text-sub truncate' }, `${getAccLabel(acc)}${acc.bindNote ? ` · ${acc.bindNote}` : ''}`),
          el('button', {
            type: 'button',
            style: 'color:var(--accent-amber); text-decoration:underline dotted; flex-shrink:0; min-height:28px;',
            onClick: () => openEditAccountModal(acc.id)
          }, `每月${acc.dueDay || 22}号还 ✎`)
        ),
        el('div', { className: 'row-between', style: 'align-items:baseline;' },
          el('div', { className: 'num-md tabular-nums', style: `color:${acc.isCalibrated ? (acc.surplusCents > 0 ? 'var(--accent-sage)' : 'var(--accent-warm)') : 'var(--text-muted)'};` }, valLabel),
          el('span', { className: 'text-2xs', style: `color:${acc.verifiedAt ? 'var(--accent-sage)' : 'var(--text-muted)'};` }, acc.verifiedAt || '待核对')
        ),
        el('div', { className: 'row-between text-xs', style: 'padding-top:8px; border-top:1px solid var(--border-hairline);' },
          el('button', { type: 'button', className: 'text-sub', style: 'min-height:32px;', onClick: () => openReconcileModal(acc.id) }, '核对账单'),
          el('button', {
            type: 'button',
            className: 'font-medium',
            style: 'color:var(--accent-sage); min-height:32px;',
            onClick: () => openTransferModal(acc.id, centsToYuan(acc.currentValueCents).toFixed(2))
          }, '去还款 →')
        )
      )
    );
  });

  const filters = [
    { id: 'all', label: '全部' },
    { id: 'transfer', label: '内部转账' },
    ...m.liquidAccounts.map(a => ({ id: a.id, label: a.name })),
    ...m.creditAccounts.map(a => ({ id: a.id, label: a.name }))
  ];
  const filterRow = document.getElementById('ledgerFilterRow');
  clearChildren(filterRow);
  filters.forEach(f => {
    const on = ledgerFilter === f.id;
    filterRow.appendChild(
      el('button', {
        type: 'button',
        className: 'pill-btn',
        style: {
          padding: '4px 10px',
          whiteSpace: 'nowrap',
          backgroundColor: on ? 'var(--accent-lavender-soft)' : 'transparent',
          borderColor: on ? 'var(--accent-lavender)' : 'var(--border-hairline)',
          color: on ? 'var(--accent-lavender)' : 'var(--text-sub)'
        },
        onClick: () => { ledgerFilter = f.id; ledgerPageLimit = 120; renderLedger(); }
      }, f.label)
    );
  });

  const q = ledgerSearchQuery.trim().toLowerCase();
  const clearBtn = document.getElementById('ledgerClearFilterBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !q && !ledgerMonthFilter);

  const list = state.transactions.filter(t => {
    if (ledgerFilter !== 'all') {
      if (ledgerFilter === 'transfer' && t.kind !== 'transfer') return false;
      if (ledgerFilter !== 'transfer' && t.accountId !== ledgerFilter && t.fromAccountId !== ledgerFilter && t.toAccountId !== ledgerFilter) return false;
    }
    if (ledgerMonthFilter && !(t.date || '').startsWith(ledgerMonthFilter)) return false;
    if (q) {
      const amtStr = centsToYuan(txCents(t)).toFixed(2);
      const hay = `${t.merchant || ''} ${t.category || ''} ${t.date || ''} ${amtStr}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('ledgerCountBadge').textContent = `(${list.length})`;
  document.getElementById('ledgerChevron').style.transform = ledgerCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
  document.getElementById('ledgerSearchRow')?.classList.toggle('hidden', ledgerCollapsed);

  const wrap = document.getElementById('ledgerListWrap');
  wrap.classList.toggle('hidden', ledgerCollapsed);
  clearChildren(wrap);

  const shown = list.slice(0, ledgerPageLimit);
  if (shown.length === 0) {
    wrap.appendChild(el('div', { className: 'text-xs text-muted', style: 'text-align:center; padding:28px 0;' }, q || ledgerMonthFilter ? '没有匹配的记录' : '暂无记录'));
  } else {
    shown.forEach(t => {
      const cents = txCents(t);
      if (t.kind === 'transfer') {
        const fr = state.accounts.find(a => a.id === t.fromAccountId);
        const to = state.accounts.find(a => a.id === t.toAccountId);
        wrap.appendChild(
          el('div', { className: 'ledger-row' },
            el('div', { style: 'min-width:0;' },
              el('div', { className: 'text-sm font-medium truncate' }, `⇄ ${t.merchant}`),
              el('div', { className: 'text-2xs text-muted' }, `${(t.date || '').slice(5)} · ${getAccLabel(fr)} → ${getAccLabel(to)}`)
            ),
            el('div', { className: 'row-center', style: 'flex-shrink:0;' },
              el('span', { className: 'text-2xs text-muted', style: 'padding:2px 8px; border-radius:999px; background-color:var(--bg-subtle);' }, '不计消费'),
              el('span', { className: 'text-sm font-semibold tabular-nums' }, formatMoney(cents)),
              el('button', { type: 'button', className: 'tx-edit-btn', onClick: () => openEditTxModal(t.id) }, '编辑')
            )
          )
        );
      } else {
        const acc = state.accounts.find(a => a.id === t.accountId);
        const f = FEELINGS.find(x => x.id === t.feeling) || FEELINGS[0];
        const refundTag = t.refundedCents ? `（已退 ${formatMoney(t.refundedCents)}）` : '';
        wrap.appendChild(
          el('div', { className: 'ledger-row' },
            el('div', { style: 'min-width:0; cursor:pointer;', onClick: () => openEditTxModal(t.id) },
              el('div', { className: 'text-sm font-medium truncate' }, `${t.merchant}${refundTag}`),
              el('div', { className: 'row-center text-2xs text-muted', style: 'gap:6px; margin-top:2px; flex-wrap:wrap;' },
                el('span', null, `${(t.date || '').slice(5)} · ${getAccLabel(acc)}`),
                el('span', { style: 'padding:1px 6px; border-radius:6px; background-color:var(--bg-subtle); color:var(--text-sub);' }, normalizeCategory(t.category)),
                el('span', { style: `padding:1px 7px; border-radius:999px; background-color:${f.bg}; color:${f.color}; font-weight:500;` }, f.label)
              )
            ),
            el('div', { className: 'row-center', style: 'flex-shrink:0;' },
              el('span', { className: 'text-sm font-semibold tabular-nums', style: 'min-width:64px; text-align:right;' }, `-${formatMoney(cents)}`),
              el('button', { type: 'button', className: 'tx-edit-btn', onClick: () => openEditTxModal(t.id) }, '编辑')
            )
          )
        );
      }
    });
  }

  const moreWrap = document.getElementById('ledgerLoadMoreWrap');
  const moreBtn = document.getElementById('ledgerLoadMoreBtn');
  if (moreWrap && moreBtn) {
    const remaining = list.length - shown.length;
    if (!ledgerCollapsed && remaining > 0) {
      moreWrap.classList.remove('hidden');
      moreBtn.textContent = `加载更多（还有 ${remaining} 笔，共 ${list.length} 笔）`;
    } else {
      moreWrap.classList.add('hidden');
    }
  }
}

function toggleTxCollapse() { ledgerCollapsed = !ledgerCollapsed; renderLedger(); }

function cycleTxFeeling(id) {
  if (commitMutation(s => {
    const t = s.transactions.find(x => x.id === id);
    if (!t) return;
    t.feeling = FEELINGS[(FEELINGS.findIndex(x => x.id === t.feeling) + 1) % FEELINGS.length].id;
  })) renderAll();
}

function cycleTxCategory(id) {
  let nextCat = '其他';
  if (commitMutation(s => {
    const t = s.transactions.find(x => x.id === id);
    if (!t) return;
    const idx = ALL_CATEGORIES.indexOf(normalizeCategory(t.category));
    nextCat = ALL_CATEGORIES[(idx + 1) % ALL_CATEGORIES.length];
    t.category = nextCat;
  })) {
    renderAll();
    showToast(`分类已改为「${nextCat}」`);
  }
}

function deleteTx(id) {
  const target = state.transactions.find(t => t.id === id);
  if (!target) return;
  const backupTx = structuredClone(target);
  if (commitMutation(s => { s.transactions = s.transactions.filter(t => t.id !== id); })) {
    renderAll();
    showToast(
      `已删除「${backupTx.merchant}」`,
      '撤销',
      () => {
        if (commitMutation(s => {
          s.transactions.unshift(backupTx);
          s.transactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        })) {
          renderAll();
          showToast('已恢复该笔记录 ✓');
        }
      }
    );
  }
}

// ==================== REPORTS, PIE CHART, TRUE 7-DAY REFLECTION & FACT-BASED STORY ====================
const PIE_COLORS = ['#5B4F7D', '#3D6B54', '#A95740', '#8E6524', '#52778F', '#8F6388', '#736C85'];

function setPiePreset(preset) {
  piePreset = preset;
  const customBox = document.getElementById('pieCustomRange');
  if (customBox) {
    customBox.classList.toggle('hidden', preset !== 'custom');
    if (preset === 'custom') {
      const sEl = document.getElementById('pieStartDate');
      const eEl = document.getElementById('pieEndDate');
      if (sEl && !sEl.value) sEl.value = shiftDaysISO(-90);
      if (eEl && !eEl.value) eEl.value = getTodayISO();
    }
  }
  renderCategoryPie();
}

function renderCategoryPie() {
  document.querySelectorAll('.pie-preset-btn').forEach(btn => {
    const on = btn.getAttribute('data-pie-preset') === piePreset;
    btn.style.backgroundColor = on ? 'var(--accent-lavender-soft)' : 'transparent';
    btn.style.borderColor = on ? 'var(--accent-lavender)' : 'var(--border-hairline)';
    btn.style.color = on ? 'var(--accent-lavender)' : 'var(--text-sub)';
  });

  const today = getTodayISO();
  let start = today.slice(0, 7) + '-01';
  let end = today.slice(0, 7) + '-' + String(daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)))).padStart(2, '0');
  if (piePreset === '3m') { start = shiftDaysISO(-90); end = today; }
  else if (piePreset === '1y') { start = shiftDaysISO(-365); end = today; }
  else if (piePreset === 'custom') {
    start = document.getElementById('pieStartDate')?.value || shiftDaysISO(-90);
    end = document.getElementById('pieEndDate')?.value || today;
    if (start > end) { const tmp = start; start = end; end = tmp; }
  }

  const expenses = state.transactions.filter(t => {
    if (t.kind !== 'expense') return false;
    const d = (t.date || '').slice(0, 10);
    return d >= start && d <= end;
  });

  const box = document.getElementById('categoryPieContainer');
  if (!box) return;
  clearChildren(box);

  const totalCents = expenses.reduce((s, t) => s + txCents(t), 0);
  if (totalCents <= 0) {
    box.appendChild(el('div', { className: 'text-xs text-muted', style: 'padding:20px 0;' }, `该时间段（${start} ~ ${end}）暂无支出记录`));
    return;
  }

  const catMap = {};
  expenses.forEach(t => {
    const k = normalizeCategory(t.category);
    catMap[k] = (catMap[k] || 0) + txCents(t);
  });
  const slices = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

  const r = 56, cx = 74, cy = 74, circ = 2 * Math.PI * r;
  let offset = 0;
  const arcNodes = slices.map(([, valCents], idx) => {
    const frac = valCents / totalCents;
    const len = frac * circ;
    const color = PIE_COLORS[idx % PIE_COLORS.length];
    const seg = svgEl('circle', {
      cx, cy, r,
      fill: 'none',
      stroke: color,
      'stroke-width': '20',
      'stroke-dasharray': `${len.toFixed(2)} ${Math.max(0, circ - len).toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      transform: `rotate(-90 ${cx} ${cy})`
    });
    offset += len;
    return seg;
  });

  const donutSvg = svgEl('svg', { viewBox: '0 0 148 148', width: '148', height: '148', style: 'flex-shrink:0;', 'aria-label': '分类支出环形饼图' },
    svgEl('circle', { cx, cy, r, fill: 'none', stroke: 'var(--bg-subtle)', 'stroke-width': '20' }),
    arcNodes,
    svgEl('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', 'font-size': '11', fill: 'var(--text-muted)' }, '总支出'),
    svgEl('text', { x: cx, y: cy + 15, 'text-anchor': 'middle', 'font-size': '13', 'font-weight': '600', fill: 'var(--text-main)' }, formatMoney(totalCents, { trimZeroCents: totalCents % 100 === 0 }))
  );

  const legend = el('div', { className: 'stack-sm', style: 'flex:1; min-width:170px;' },
    slices.map(([cat, valCents], idx) => {
      const pct = Math.round((valCents / totalCents) * 100);
      const color = PIE_COLORS[idx % PIE_COLORS.length];
      return el('div', { className: 'row-between text-xs' },
        el('span', { className: 'row-center', style: 'gap:7px;' },
          el('i', { style: `width:9px; height:9px; border-radius:999px; background-color:${color}; display:inline-block;` }),
          el('span', null, cat)
        ),
        el('span', { className: 'tabular-nums font-medium' },
          `${formatMoney(valCents)} `,
          el('span', { className: 'text-muted' }, `(${pct}%)`)
        )
      );
    })
  );

  box.appendChild(donutSvg);
  box.appendChild(legend);
}

function switchReportMode(mode) {
  reportMode = mode;
  document.getElementById('report-month').classList.toggle('hidden', mode !== 'month');
  document.getElementById('report-year').classList.toggle('hidden', mode !== 'year');
  renderReports();
}

function setReflection(txId, val) {
  let targetCat = null;
  if (!commitMutation(s => {
    const t = s.transactions.find(x => x.id === txId);
    if (!t) return;
    t.reflection = val;
    targetCat = normalizeCategory(t.category);
  })) return;

  if (val === 'worth') {
    pendingGuardPrompt = null;
    showToast('✨ 已记录：一周后依然觉得很值');
  } else if (val === 'ok') {
    pendingGuardPrompt = null;
    showToast('已记录：使用频率一般');
  } else {
    pendingGuardPrompt = { category: targetCat };
    showToast('已记录为有点吃灰');
  }
  renderReports();
  renderLedger();
}

function enableCategoryGuard(cat) {
  const normCat = normalizeCategory(cat);
  const thCents = state.guardThresholdCents || 15000;
  if (commitMutation(s => {
    if (!s.learnedRules.guardCategories.some(g => normalizeCategory(g.category) === normCat)) {
      s.learnedRules.guardCategories.push({ category: normCat, threshold: centsToYuan(thCents) });
    }
  })) {
    pendingGuardPrompt = null;
    renderReports();
    renderMemoryChips();
    showToast(`已开启：「${normCat}」满 ${formatMoney(thCents, { trimZeroCents: true })} 时轻提醒`);
  }
}

function isTxEligibleFor7DayReflection(t, todayISO, thCents) {
  if (!t || t.kind !== 'expense') return false;
  if (t.feeling === 'essential') return false;
  if (txCents(t) < thCents) return false;
  if (t.reflection) return false;
  if (skippedReflectionIds.has(t.id)) return false;
  const txDay = (t.date || '').slice(0, 10);
  if (!txDay) return false;
  const elapsed = diffCalendarDays(txDay, todayISO);
  // P1 #14: Strictly require at least 7 local calendar days elapsed! (Day 0..6 NEVER appear!)
  // Also cap imported historical backfills to 90 days so importing a full year doesn't interrogate ancient receipts.
  if (elapsed < 7) return false;
  if (t.source === 'import' && elapsed > 90) return false;
  return true;
}

function renderReports() {
  const bM = document.getElementById('repBtnMonth');
  const bY = document.getElementById('repBtnYear');
  bM.style.backgroundColor = reportMode === 'month' ? 'var(--accent-lavender-soft)' : 'transparent';
  bM.style.color = reportMode === 'month' ? 'var(--accent-lavender)' : 'var(--text-sub)';
  bY.style.backgroundColor = reportMode === 'year' ? 'var(--accent-lavender-soft)' : 'transparent';
  bY.style.color = reportMode === 'year' ? 'var(--accent-lavender)' : 'var(--text-sub)';

  renderCategoryPie();

  const todayISO = getTodayISO();
  const thCents = state.guardThresholdCents || 15000;
  const refBody = document.getElementById('reflectionBody');
  clearChildren(refBody);

  if (pendingGuardPrompt) {
    refBody.appendChild(
      el('div', { className: 'subtle-row stack-sm text-xs', style: 'background-color:var(--accent-amber-soft); border-color:var(--accent-amber);' },
        el('div', null, `下次记「${pendingGuardPrompt.category}」超过阈值 ${formatMoney(thCents, { trimZeroCents: true })} 时，让小幽灵轻轻提醒你一下吗？`),
        el('div', { className: 'row-center' },
          el('button', {
            type: 'button',
            className: 'btn-primary btn-tactile',
            style: 'padding:6px 12px; font-size:12px; background-color:var(--accent-amber);',
            onClick: () => enableCategoryGuard(pendingGuardPrompt.category)
          }, '好的，开启'),
          el('button', {
            type: 'button',
            className: 'text-xs text-sub',
            style: 'padding:6px 10px;',
            onClick: () => { pendingGuardPrompt = null; renderReports(); }
          }, '不用了')
        )
      )
    );
  } else {
    // Select at most ONE eligible >=7-day transaction at a time!
    const pendingRef = state.transactions.find(t => isTxEligibleFor7DayReflection(t, todayISO, thCents));
    const waitingUnder7Count = state.transactions.filter(t => {
      if (!t || t.kind !== 'expense' || t.feeling === 'essential' || txCents(t) < thCents || t.reflection) return false;
      const elapsed = diffCalendarDays((t.date || '').slice(0, 10), todayISO);
      return elapsed >= 0 && elapsed < 7;
    }).length;

    if (pendingRef) {
      const daysAgo = diffCalendarDays((pendingRef.date || '').slice(0, 10), todayISO);
      const oldFeel = FEELINGS.find(f => f.id === pendingRef.feeling)?.label || '客观记录';
      refBody.appendChild(
        el('div', { className: 'subtle-row stack-sm text-xs' },
          el('div', null,
            `${daysAgo} 天前那笔 `,
            el('strong', null, `「${pendingRef.merchant} · ${formatMoney(txCents(pendingRef))}」`),
            `（当时体感：${oldFeel}），现在回头看觉得值吗？`
          ),
          el('div', { className: 'row-wrap' },
            el('button', {
              type: 'button',
              className: 'btn-tactile',
              style: 'flex:1; min-width:72px; padding:8px; border-radius:12px; background-color:var(--accent-sage-soft); color:var(--accent-sage); font-weight:500;',
              onClick: () => setReflection(pendingRef.id, 'worth')
            }, '常用/超值'),
            el('button', {
              type: 'button',
              className: 'btn-tactile',
              style: 'flex:1; min-width:72px; padding:8px; border-radius:12px; background-color:var(--bg-card); color:var(--text-sub); border:1px solid var(--border-hairline);',
              onClick: () => setReflection(pendingRef.id, 'ok')
            }, '偶尔/一般'),
            el('button', {
              type: 'button',
              className: 'btn-tactile',
              style: 'flex:1; min-width:72px; padding:8px; border-radius:12px; background-color:var(--accent-warm-soft); color:var(--accent-warm); font-weight:500;',
              onClick: () => setReflection(pendingRef.id, 'dust')
            }, '有点吃灰'),
            el('button', {
              type: 'button',
              className: 'text-2xs text-muted',
              style: 'padding:6px 8px;',
              onClick: () => { skippedReflectionIds.add(pendingRef.id); renderReports(); }
            }, '先跳过')
          )
        )
      );
    } else {
      const reviewed = state.transactions.filter(t => t.kind === 'expense' && t.reflection);
      const worthCnt = reviewed.filter(t => t.reflection === 'worth').length;
      const dustCents = reviewed.filter(t => t.reflection === 'dust').reduce((s, t) => s + txCents(t), 0);
      const msg = reviewed.length > 0
        ? `已回看 ${reviewed.length} 笔，其中 ${worthCnt} 笔依然超值（吃灰合计 ${formatMoney(dustCents)}）`
        : (waitingUnder7Count > 0
            ? `有 ${waitingUnder7Count} 笔新近消费未满 7 天，满一周后再来轻轻问你`
            : `近期满 7 天且 ≥${formatMoney(thCents, { trimZeroCents: true })} 的非刚需已全部回看完毕 ✓`);
      refBody.appendChild(
        el('div', { className: 'row-between text-xs text-sub' },
          el('span', null, msg),
          el('button', {
            type: 'button',
            style: 'color:var(--accent-lavender); text-decoration:underline dotted; flex-shrink:0; padding:4px;',
            onClick: () => switchTab('settings')
          }, '改总阈值')
        )
      );
    }
  }

  // Monthly Summary & Monthly Emotion Bars (STRICTLY SCOPED TO CURRENT MONTH + EXACT INTEGER CENTS!)
  const m = getMetrics();
  const nowMonthPrefix = todayISO.slice(0, 7);
  const monthExpenses = state.transactions.filter(t => t.kind === 'expense' && (t.date || '').startsWith(nowMonthPrefix));
  const monthTotalCents = monthExpenses.reduce((s, t) => s + txCents(t), 0);

  const { skin } = resolveActiveGhostSkin();
  const mGhost = document.getElementById('monthGhostArt');
  clearChildren(mGhost);
  mGhost.appendChild(createGhostSVGElement(skin, 64));

  document.getElementById('monthVerdict').textContent = `本月变动支出 ${formatMoney(m.spentTotalCents)}，存钱罐计划锁 ${formatMoney(state.savingsGoalCents, { trimZeroCents: true })}。`;
  document.getElementById('monthFixedRatio').textContent = state.baselineIncomeCents > 0
    ? `固定刚需占基线 ${Math.round((m.fixedTotalCents / state.baselineIncomeCents) * 100)}%`
    : '尚未设置月收入基线';

  const emoBox = document.getElementById('monthEmotionBars');
  clearChildren(emoBox);
  if (monthTotalCents <= 0) {
    emoBox.appendChild(el('div', { className: 'text-xs text-muted', style: 'padding:8px 0;' }, '本月暂无支出记录，记一笔后自动展示体感占比'));
  } else {
    FEELINGS.forEach(fl => {
      const valCents = monthExpenses.filter(t => (t.feeling || 'neutral') === fl.id).reduce((s, t) => s + txCents(t), 0);
      const pct = Math.min(100, Math.round((valCents / monthTotalCents) * 100));
      emoBox.appendChild(
        el('div', { className: 'stack-sm', style: 'gap:4px;' },
          el('div', { className: 'row-between text-xs' },
            el('span', null, fl.label),
            el('span', { className: 'tabular-nums' },
              `${formatMoney(valCents)} `,
              el('span', { className: 'text-muted' }, `(${pct}%)`)
            )
          ),
          el('div', { className: 'bar-track' },
            el('div', { className: 'bar-fill', style: `width:${pct}%; background-color:${fl.color};` })
          )
        )
      );
    });
  }

  renderStorySlide();
}

function renderStorySlide() {
  document.querySelectorAll('.story-seg').forEach((seg, i) => {
    seg.style.backgroundColor = i <= storyIdx ? 'var(--accent-lavender)' : 'var(--border-hairline)';
  });
  document.getElementById('storyPageIndicator').textContent = `${storyIdx + 1} / 4`;
  document.getElementById('btnPrevStory').style.opacity = storyIdx === 0 ? '0.35' : '1';
  document.getElementById('btnNextStory').textContent = storyIdx === 3 ? '再看一遍 ↺' : '下一页 →';

  const body = document.getElementById('storySlideBody');
  clearChildren(body);

  const currentYear = String(new Date().getFullYear());
  const yearExpenses = state.transactions.filter(t => t.kind === 'expense' && (t.date || '').startsWith(currentYear));
  const scopeExpenses = yearExpenses.length > 0 ? yearExpenses : state.transactions.filter(t => t.kind === 'expense');
  const scopeLabel = yearExpenses.length > 0 ? `${currentYear} 年度` : '累计账本';

  if (storyIdx === 0) {
    // Fact-based dynamic summary (NEVER claim coffee persona if user has zero coffee records!)
    let headline = '账本刚刚开启';
    let subline = '记下第一笔消费或导入账单后，这里会生成属于你的真实消费回顾。';
    if (scopeExpenses.length > 0) {
      const catTotals = {};
      scopeExpenses.forEach(t => {
        const c = normalizeCategory(t.category);
        catTotals[c] = (catTotals[c] || 0) + txCents(t);
      });
      const topCat = Object.entries(catTotals).sort((a, b) => b[1] - a[1])[0][0];
      const reviewed = scopeExpenses.filter(t => t.reflection);
      const worthCnt = reviewed.filter(t => t.reflection === 'worth').length;
      headline = `偏爱「${topCat}」的务实记录者`;
      subline = reviewed.length > 0
        ? `${scopeLabel}已记录 ${scopeExpenses.length} 笔消费；你回看了 ${reviewed.length} 笔大额支出，其中 ${worthCnt} 笔至今依然喜欢。`
        : `${scopeLabel}已记录 ${scopeExpenses.length} 笔真实消费，占比最高的是「${topCat}」。`;
    }
    body.appendChild(
      el('div', { style: 'display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px;' },
        el('div', { className: 'text-xs', style: 'color:var(--accent-sage); letter-spacing:0.1em;' }, `${scopeLabel}事实肖像`),
        createGhostSVGElement('hat_smile', 124),
        el('div', { style: 'font-size:21px; font-weight:600;' }, headline),
        el('div', { className: 'text-xs text-sub', style: 'max-width:270px; line-height:1.65;' }, subline)
      )
    );
  } else if (storyIdx === 1) {
    const totalSpentCents = scopeExpenses.reduce((s, t) => s + txCents(t), 0);
    body.appendChild(
      el('div', { className: 'stack-md', style: 'text-align:center;' },
        el('div', { className: 'text-xs text-muted' }, `${scopeLabel}已记录净支出`),
        el('div', { className: 'hero-num tabular-nums', style: 'color:var(--accent-lavender);' }, formatMoney(totalSpentCents)),
        el('div', { className: 'text-xs text-sub' }, `共 ${scopeExpenses.length} 笔真实记录 · 每月计划存 ${formatMoney(state.savingsGoalCents, { trimZeroCents: true })}`)
      )
    );
  } else if (storyIdx === 2) {
    // Strictly mutually exclusive: delayed reflection ALWAYS overrides purchase-time feeling!
    const dust = scopeExpenses.filter(t => t.reflection === 'dust').slice(0, 3);
    const dustIds = new Set(dust.map(t => t.id));
    const worth = scopeExpenses
      .filter(t => !dustIds.has(t.id) && (t.reflection === 'worth' || (!t.reflection && t.feeling === 'happy')))
      .slice(0, 3);

    const buildList = (arr, emptyMsg) => arr.length
      ? arr.map(t => el('div', { className: 'row-between text-xs', style: 'padding:5px 0;' },
          el('span', { className: 'truncate' }, t.merchant),
          el('span', { className: 'font-medium tabular-nums', style: 'flex-shrink:0;' }, formatMoney(txCents(t)))
        ))
      : [el('div', { className: 'text-xs text-muted', style: 'padding:6px 0;' }, emptyMsg)];

    body.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'text-sm font-semibold', style: 'text-align:center;' }, '回看 · 依然喜欢 vs 有点吃灰'),
        el('div', { className: 'subtle-row' },
          el('div', { className: 'text-xs font-medium', style: 'color:var(--accent-sage); margin-bottom:4px;' }, '回看依然超值 / 买到快乐'),
          ...buildList(worth, '暂无标记记录')
        ),
        el('div', { className: 'subtle-row' },
          el('div', { className: 'text-xs font-medium', style: 'color:var(--accent-warm); margin-bottom:4px;' }, '7 天后回看有点吃灰'),
          ...buildList(dust, '暂未标记吃灰')
        )
      )
    );
  } else {
    body.appendChild(
      el('div', { style: 'display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px;' },
        createGhostSVGElement(resolveActiveGhostSkin().skin, 118),
        el('div', { style: 'font-size:20px; font-weight:600;' }, '愿你轻松把账算清'),
        el('div', { className: 'text-xs text-sub', style: 'max-width:260px; line-height:1.6;' },
          '漏记几天也没关系，',
          el('br'),
          '搞清什么钱花得值，就能安心为喜欢的生活买单。'
        )
      )
    );
  }
}

function nextStory() { storyIdx = (storyIdx + 1) % 4; renderStorySlide(); }
function prevStory() { if (storyIdx > 0) { storyIdx--; renderStorySlide(); } }

// ==================== SETTINGS ====================
function renderSettings() {
  document.getElementById('setBaselineInput').value = state.baselineIncome;
  document.getElementById('setSavingsInput').value = state.savingsGoal;
  document.getElementById('setPaydayInput').value = state.payday;
  document.getElementById('setGuardThresholdInput').value = state.guardThreshold || 150;

  const rollbackBtn = document.getElementById('restoreRollbackBtn');
  if (rollbackBtn) rollbackBtn.classList.toggle('hidden', !hasPreRestoreSnapshot());

  const accList = document.getElementById('settingsAccountList');
  clearChildren(accList);
  state.accounts.filter(a => !a.archived).forEach(a => {
    const isDef = state.defaultAccountId === a.id;
    const chk = el('input', {
      type: 'checkbox',
      checked: a.enabled,
      style: 'accent-color:#5B4F7D; width:16px; height:16px; flex-shrink:0;',
      onChange: () => toggleAccountEnabled(a.id)
    });
    accList.appendChild(
      el('div', { className: 'subtle-row row-between text-xs', style: 'flex-wrap:wrap;' },
        el('label', { className: 'row-center', style: 'cursor:pointer; min-width:0; flex:1;' },
          chk,
          el('span', { className: 'font-medium truncate' }, getAccLabel(a)),
          el('span', { className: 'text-2xs text-muted', style: 'flex-shrink:0;' }, a.type === 'credit' ? `信用·${a.dueDay || 22}号` : '流动')
        ),
        el('div', { className: 'row-center', style: 'gap:6px; flex-shrink:0;' },
          a.enabled ? el('button', {
            type: 'button',
            className: 'text-2xs',
            style: `padding:4px 8px; min-height:28px; border-radius:999px; background-color:${isDef ? 'var(--accent-sage-soft)' : 'transparent'}; color:${isDef ? 'var(--accent-sage)' : 'var(--text-muted)'};`,
            onClick: () => { if (commitMutation(s => { s.defaultAccountId = a.id; })) renderAll(); }
          }, isDef ? '默认 ✓' : '设默认') : null,
          el('button', {
            type: 'button',
            className: 'text-2xs',
            style: 'padding:4px 9px; min-height:28px; border-radius:8px; background-color:var(--bg-card); color:var(--accent-lavender);',
            onClick: () => openEditAccountModal(a.id)
          }, '编辑'),
          el('button', {
            type: 'button',
            className: 'text-xs',
            style: 'color:var(--accent-warm); padding:4px 8px; min-height:28px;',
            'aria-label': `删除或归档 ${getAccLabel(a)}`,
            onClick: () => deleteAccountFromSettings(a.id)
          }, '✕')
        )
      )
    );
  });

  const archivedAccs = state.accounts.filter(a => a.archived);
  if (archivedAccs.length > 0) {
    accList.appendChild(
      el('div', { className: 'text-2xs text-muted', style: 'padding-top:4px;' },
        `已归档历史账户（${archivedAccs.length}）：`,
        ...archivedAccs.map(a => el('button', {
          type: 'button',
          className: 'pill-btn text-2xs',
          style: 'margin:2px 4px 2px 0; padding:2px 8px; min-height:24px;',
          onClick: () => {
            if (commitMutation(s => {
              const target = s.accounts.find(x => x.id === a.id);
              if (target) { target.archived = false; target.enabled = true; }
            })) {
              renderAll();
              showToast(`已恢复账户「${a.name}」`);
            }
          }
        }, `${a.name} · 点此恢复`))
      )
    );
  }

  const fixedMCents = state.fixedBills.reduce((s, b) => s + getFixedMonthlyCostCents(b), 0);
  document.getElementById('settingsFixedMonthly').textContent = `${formatMoney(fixedMCents)}/月`;

  const fixList = document.getElementById('settingsFixedList');
  clearChildren(fixList);
  if (state.fixedBills.length === 0) {
    fixList.appendChild(el('div', { className: 'text-xs text-muted' }, '暂无固定刚需'));
  } else {
    state.fixedBills.forEach(b => {
      const mCents = getFixedMonthlyCostCents(b);
      fixList.appendChild(
        el('div', { className: 'subtle-row row-between text-xs', style: 'padding:10px 12px;' },
          el('span', null,
            `${b.name} `,
            el('span', { className: 'text-muted' }, b.cycle === 'yearly' ? `(年费 ${formatMoney(b.amountCents)} → 本月摊 ${formatMoney(mCents)})` : `(${formatMoney(mCents)}/月)`)
          ),
          el('button', {
            type: 'button',
            className: 'text-muted',
            style: 'padding:4px 8px; min-height:28px;',
            onClick: () => {
              if (commitMutation(s => { s.fixedBills = s.fixedBills.filter(x => x.id !== b.id); })) renderAll();
            }
          }, '✕')
        )
      );
    });
  }
}

function updateSettingsBasic() {
  const bP = parseDecimalToCentsStrict(document.getElementById('setBaselineInput').value, false);
  const sP = parseDecimalToCentsStrict(document.getElementById('setSavingsInput').value, false);
  const p = parseInt(document.getElementById('setPaydayInput').value, 10);
  const gP = parseDecimalToCentsStrict(document.getElementById('setGuardThresholdInput').value, false);

  if (commitMutation(s => {
    if (bP.cents !== null && bP.cents >= 0) {
      s.baselineIncomeCents = bP.cents;
      s.baselineIncome = centsToYuan(bP.cents);
      s.budgetConfigured = bP.cents > 0;
    }
    if (sP.cents !== null && sP.cents >= 0) {
      s.savingsGoalCents = sP.cents;
      s.savingsGoal = centsToYuan(sP.cents);
    }
    if (p >= 1 && p <= 31) s.payday = p;
    if (gP.cents !== null && gP.cents >= 1000) {
      s.guardThresholdCents = gP.cents;
      s.guardThreshold = centsToYuan(gP.cents);
    }
  })) {
    renderAll();
    showToast('设置已保存 ✓');
  }
}

function toggleAccountEnabled(id) {
  const activeEnabled = state.accounts.filter(a => a.enabled && !a.archived);
  const acc = state.accounts.find(a => a.id === id);
  if (!acc) return;
  if (acc.enabled && activeEnabled.length <= 1) {
    showToast('至少保留 1 个启用账户');
    renderSettings();
    return;
  }
  if (commitMutation(s => {
    const target = s.accounts.find(a => a.id === id);
    if (!target) return;
    target.enabled = !target.enabled;
    if (s.defaultAccountId === id && !target.enabled) {
      const next = s.accounts.find(a => a.enabled && !a.archived);
      if (next) s.defaultAccountId = next.id;
    }
  })) renderAll();
}

function addAccountFromSettings() {
  const name = (document.getElementById('addAccName')?.value || '').trim();
  const last4 = (document.getElementById('addAccLast4')?.value || '').replace(/\D/g, '').slice(0, 4);
  const type = document.getElementById('addAccType')?.value === 'credit' ? 'credit' : 'liquid';
  if (!name) { showToast('请填写账户名称'); return; }
  if (commitMutation(s => {
    s.accounts.push({
      id: 'acc_' + Date.now(),
      name,
      last4,
      type,
      enabled: true,
      archived: false,
      initialBalance: 0,
      initialBalanceCents: 0,
      initialDebt: 0,
      initialDebtCents: 0,
      reconciledBalanceCents: null,
      reconciledDebtCents: null,
      reconciledAt: null,
      dueDay: type === 'credit' ? 22 : null,
      bindNote: '',
      verifiedAt: null
    });
    if (last4 && !s.learnedRules.selfCardLast4s.includes(last4)) s.learnedRules.selfCardLast4s.push(last4);
  })) {
    document.getElementById('addAccName').value = '';
    document.getElementById('addAccLast4').value = '';
    renderAll();
    showToast('账户已添加 ✓');
  }
}

function deleteAccountFromSettings(id) {
  const activeAccs = state.accounts.filter(a => !a.archived);
  if (activeAccs.length <= 1) { showToast('至少保留 1 个有效账户'); return; }
  const hasHistory = state.transactions.some(t => t.accountId === id || t.fromAccountId === id || t.toAccountId === id);

  if (commitMutation(s => {
    if (hasHistory) {
      // Archive instead of hard-deleting so historical transactions never have dangling account references!
      const target = s.accounts.find(a => a.id === id);
      if (target) { target.archived = true; target.enabled = false; }
    } else {
      s.accounts = s.accounts.filter(a => a.id !== id);
    }
    if (!s.accounts.some(a => a.enabled && !a.archived)) {
      const first = s.accounts.find(a => !a.archived);
      if (first) first.enabled = true;
    }
    if (s.defaultAccountId === id) {
      const nextDef = s.accounts.find(a => a.enabled && !a.archived);
      if (nextDef) s.defaultAccountId = nextDef.id;
    }
  })) {
    renderAll();
    showToast(hasHistory ? '该账户含历史账单，已安全归档（随时可恢复）' : '已删除该空白账户');
  }
}

function addFixedFromSettings() {
  const name = (document.getElementById('addFixName')?.value || '').trim();
  const parsed = parseDecimalToCentsStrict(document.getElementById('addFixAmt')?.value || '', false);
  const cycle = document.getElementById('addFixCycle')?.value === 'yearly' ? 'yearly' : 'monthly';
  if (!name || parsed.cents === null || parsed.cents <= 0) {
    showToast('请填写固定刚需名称与有效金额');
    return;
  }
  if (commitMutation(s => {
    s.fixedBills.push({
      id: 'f_' + Date.now(),
      name,
      amountCents: parsed.cents,
      amount: centsToYuan(parsed.cents),
      utilityReserveCents: 0,
      utilityReserve: 0,
      cycle,
      dueDay: null,
      paidThisMonth: false,
      paidMonths: {}
    });
  })) {
    document.getElementById('addFixName').value = '';
    document.getElementById('addFixAmt').value = '';
    renderAll();
    showToast('已添加固定刚需 ✓');
  }
}

// ==================== TOAST & NON-DESTRUCTIVE OFFLINE-SAFE UPDATE CHECK ====================
let toastTimer = null;
function showToast(msg, actionLabel = null, actionFn = null) {
  const toastEl = document.getElementById('toast');
  if (!toastEl) return;
  clearChildren(toastEl);
  toastEl.appendChild(el('span', null, String(msg || '')));
  if (actionLabel && typeof actionFn === 'function') {
    toastEl.classList.add('interactive');
    toastEl.appendChild(
      el('button', {
        type: 'button',
        className: 'toast-action-btn btn-tactile',
        onClick: () => {
          toastEl.classList.remove('show', 'interactive');
          clearTimeout(toastTimer);
          actionFn();
        }
      }, actionLabel)
    );
  } else {
    toastEl.classList.remove('interactive');
  }
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show', 'interactive');
  }, actionLabel ? 5200 : 2800);
}

function hasUnsavedUserWork() {
  const quickDraft = (document.getElementById('quickInput')?.value || '').trim();
  const modalOpen = !document.getElementById('modalOverlay')?.classList.contains('hidden');
  const hasStaging = Boolean(stagingResult);
  return Boolean(quickDraft || modalOpen || hasStaging);
}

// P1 #15 & #16: NEVER wipe Cache Storage! Offline clicking keeps the cached PWA 100% bootable!
async function forceAppRefresh() {
  if (!navigator.onLine) {
    showToast('当前处于离线状态，已为你保留本机离线可用版本 ✓');
    return false;
  }
  if (!('serviceWorker' in navigator)) {
    if (!hasUnsavedUserWork()) location.reload();
    return true;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      showToast('已是最新版本（v8）');
      return true;
    }
    showToast('正在安全检查更新（不清理离线缓存）…');
    await reg.update();
    if (reg.waiting) {
      if (hasUnsavedUserWork()) {
        showToast('发现新版本，待当前草稿/导入完成后可点此应用', '立即更新', () => {
          reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
        });
      } else {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    } else {
      showToast('当前已是最新版本（v8）✓');
    }
    return true;
  } catch (err) {
    showToast('当前网络暂无法连接更新源，本机离线版本仍可正常使用 ✓');
    return false;
  }
}

// ==================== STATIC EVENT BINDINGS (CSP-CLEAN, ZERO INLINE HANDLERS) ====================
function bindStaticDOMEvents() {
  const on = (id, evt, fn) => document.getElementById(id)?.addEventListener(evt, fn);

  on('exitDemoBtn', 'click', exitDemoMode);
  on('rescueExportBtn', 'click', exportBackupJSON);
  on('obCancelReplayBtn', 'click', cancelOnboardingReplay);
  on('obDemoBtn', 'click', startWithDemoData);

  on('brandHomeBtn', 'click', () => switchTab('home'));
  document.querySelectorAll('.nav-pill[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });
  on('settingsNavBtn', 'click', () => switchTab('settings'));
  on('themeToggleBtn', 'click', toggleTheme);

  // Home
  on('pokeGhostBtn', 'click', pokeGhost);
  on('wardrobeBtn', 'click', openGhostWardrobeModal);
  on('openPlanHeroBtn', 'click', openPlanModal);
  on('openPlanMiniBtn', 'click', openPlanModal);
  on('latestTxCardBtn', 'click', () => switchTab('ledger'));

  // Quick Entry Bar (with IME isComposing guard!)
  on('voiceBtn', 'click', toggleVoiceInput);
  on('draftFeelingBtn', 'click', cycleDraftFeeling);
  on('quickInput', 'input', () => {
    draftAmountOverrideCents = null;
    previewQuickParse();
  });
  on('quickInput', 'keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      handleQuickSubmit();
    }
  });
  on('quickSubmitBtn', 'click', handleQuickSubmit);

  // Ledger
  on('openTransferBtn', 'click', () => openTransferModal());
  on('manageAccJumpBtn', 'click', () => switchTab('settings'));
  on('toggleTxCollapseBtn', 'click', toggleTxCollapse);
  on('ledgerSearchInput', 'input', (e) => {
    ledgerSearchQuery = e.target.value;
    ledgerPageLimit = 120;
    renderLedger();
  });
  on('ledgerMonthInput', 'change', (e) => {
    ledgerMonthFilter = e.target.value;
    ledgerPageLimit = 120;
    renderLedger();
  });
  on('ledgerClearFilterBtn', 'click', () => {
    ledgerSearchQuery = '';
    ledgerMonthFilter = '';
    const sInp = document.getElementById('ledgerSearchInput');
    const mInp = document.getElementById('ledgerMonthInput');
    if (sInp) sInp.value = '';
    if (mInp) mInp.value = '';
    renderLedger();
  });
  on('ledgerLoadMoreBtn', 'click', () => {
    ledgerPageLimit += 150;
    renderLedger();
  });

  // Bills Workbench
  on('mockDrillBtn', 'click', runMockMultiChannelImport);
  const dropZone = document.getElementById('dropZone');
  if (dropZone) {
    dropZone.addEventListener('click', (e) => {
      if (e.target.tagName !== 'INPUT') document.getElementById('csvFileInput')?.click();
    });
    dropZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        document.getElementById('csvFileInput')?.click();
      }
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = 'var(--accent-lavender)';
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.style.borderColor = 'var(--border-strong)';
    });
    dropZone.addEventListener('drop', handleFileDrop);
  }
  on('csvFileInput', 'change', handleFileSelect);
  on('anyFilePickerBtn', 'click', () => document.getElementById('anyFileInput')?.click());
  on('anyFileInput', 'change', handleFileSelect);
  on('undoLastBatchBtn', 'click', undoLastImportBatch);
  on('cancelStagingBtn', 'click', cancelImportStaging);
  on('commitStagingBtn', 'click', commitImportStaging);

  // Reports
  on('repBtnMonth', 'click', () => switchReportMode('month'));
  on('repBtnYear', 'click', () => switchReportMode('year'));
  document.querySelectorAll('.pie-preset-btn[data-pie-preset]').forEach(btn => {
    btn.addEventListener('click', () => setPiePreset(btn.getAttribute('data-pie-preset')));
  });
  on('pieStartDate', 'change', renderCategoryPie);
  on('pieEndDate', 'change', renderCategoryPie);
  on('btnPrevStory', 'click', prevStory);
  on('btnNextStory', 'click', nextStory);
  let touchStartX = 0;
  on('storyCardWrap', 'touchstart', (e) => { touchStartX = e.changedTouches?.[0]?.screenX || 0; });
  on('storyCardWrap', 'touchend', (e) => {
    const dx = (e.changedTouches?.[0]?.screenX || 0) - touchStartX;
    if (dx < -40) nextStory();
    else if (dx > 40) prevStory();
  });

  // Settings
  on('settingsBackHomeBtn', 'click', () => switchTab('home'));
  ['setBaselineInput', 'setSavingsInput', 'setPaydayInput', 'setGuardThresholdInput'].forEach(id => {
    on(id, 'change', updateSettingsBasic);
  });
  on('addAccountBtn', 'click', addAccountFromSettings);
  on('addFixedBtn', 'click', addFixedFromSettings);
  on('exportBackupBtn', 'click', exportBackupJSON);
  on('exportEncryptedBackupBtn', 'click', exportEncryptedBackupJSON);
  on('importBackupTriggerBtn', 'click', () => document.getElementById('backupImportInput')?.click());
  on('backupImportInput', 'change', importBackupJSON);
  on('restoreRollbackBtn', 'click', rollbackLastRestore);
  on('replayOnboardingBtn', 'click', replayOnboarding);
  on('forceRefreshBtn', 'click', forceAppRefresh);
  on('clearAllBtn', 'click', clearAllToFresh);

  // Modal Overlay & Escape Key (guarantees password/dialog Promises always settle!)
  on('modalOverlay', 'click', (e) => {
    if (e.target === document.getElementById('modalOverlay')) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('modalOverlay')?.classList.contains('hidden')) {
      closeModal();
    }
  });
}

// Safe Service Worker registration & non-disruptive update lifecycle
function initServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let swInitialized = Boolean(navigator.serviceWorker.controller);
  let swReloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First-time install claim should NOT reload; subsequent updates defer if user has unsaved work!
    if (!swInitialized) {
      swInitialized = true;
      return;
    }
    if (swReloading) return;
    if (hasUnsavedUserWork()) {
      showToast('新版本已在后台就绪，保存当前内容后点此刷新', '刷新应用', () => location.reload());
      return;
    }
    swReloading = true;
    location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      if (navigator.onLine) reg.update().catch(() => {});
    }).catch(() => {});
  });
}

bindStaticDOMEvents();
renderAll();
initServiceWorker();
