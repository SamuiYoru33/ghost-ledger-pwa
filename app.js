// GhostLedger PWA v9 — Local-First Personal Expense, Multi-Channel Bill & Android Auto-Capture App
// Hardened: Integer-cent math, atomic persistence + IDB mirror, strict backup validation,
// isolated demo sandbox, 100% XSS-free DOM construction, idempotent deduplication, and refund netting.

const STORAGE_KEY = 'ghost_ledger_pwa_v1_state';
const PRE_RESTORE_SNAPSHOT_KEY = 'ghost_ledger_pwa_pre_restore_v1';
const CORRUPT_RESCUE_KEY = 'ghost_ledger_pwa_corrupt_rescue_v1';
const VOICE_NOTICE_ACK_KEY = 'ghost_ledger_pwa_voice_ack_v1';
const SCHEMA_VERSION = 3;
const TAB_INSTANCE_ID = 'tab_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024;
const MAX_UNZIP_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_PDF_PAGES = 200;

const FEELINGS = [
  { id: 'neutral',   label: '普通记录', color: 'var(--text-sub)',        bg: 'var(--bg-subtle)' },
  { id: 'essential', label: '刚需',     color: 'var(--accent-lavender)', bg: 'var(--accent-lavender-soft)' },
  { id: 'happy',     label: '挺值',     color: 'var(--accent-sage)',     bg: 'var(--accent-sage-soft)' },
  { id: 'try',       label: '试试看',   color: 'var(--accent-amber)',    bg: 'var(--accent-amber-soft)' }
];

function normalizeFeeling(f) {
  if (f === 'treat') return 'try';
  if (f === 'essential' || f === 'happy' || f === 'try' || f === 'neutral') return f;
  return 'neutral';
}

const DUST_REASONS = ['实物不符', '闲置没用', '买贵了', '临时冲动'];

const ALL_CATEGORIES = [
  '餐饮美食', '咖啡茶饮', '超市便利', '交通出行', '网购服饰',
  '休闲娱乐', '社交人情', '医疗健康', '居家通讯', '借贷分期', '其他'
];

const LEGACY_CATEGORY_MAP = {
  '餐饮': '餐饮美食',
  '咖啡': '咖啡茶饮',
  '超市': '超市便利',
  '通勤': '交通出行',
  '交通通勤': '交通出行',
  '汽车出行': '交通出行',
  '购物': '网购服饰',
  '娱乐': '休闲娱乐'
};

function normalizeCategory(cat) {
  if (!cat) return '其他';
  if (LEGACY_CATEGORY_MAP[cat]) return LEGACY_CATEGORY_MAP[cat];
  return ALL_CATEGORIES.includes(cat) ? cat : '其他';
}

const GHOST_DAILY_THEMES = [
  { id: 'auto',       label: '自动（随作息与节日）', short: '自动' },
  { id: 'coffee',     label: '☕ 冰美式打工',        short: '冰美式打工' },
  { id: 'headphones', label: '🎧 摸鱼戴耳机',        short: '摸鱼戴耳机' },
  { id: 'sleepy',     label: '🥱 早八困困',          short: '早八困困' },
  { id: 'hat_smile',  label: '✨ 元气小尖帽',        short: '元气小尖帽' },
  { id: 'latenight',  label: '🌙 深夜小毯子',        short: '深夜小毯子' }
];

const GHOST_FESTIVAL_THEMES = [
  { id: 'christmas', label: '🎄 圣诞飘雪帽', windowText: '12月15日–26日自动出场' },
  { id: 'newyear',   label: '🏮 新年摇灯笼', windowText: '元旦与春节期自动出场' },
  { id: 'halloween', label: '🎃 万圣暖南瓜', windowText: '10月25日–11月2日自动出场' },
  { id: 'payday',    label: '👑 发薪日皇冠', windowText: '每月发薪日当天自动出场' }
];

const GHOST_THEMES = [...GHOST_DAILY_THEMES, ...GHOST_FESTIVAL_THEMES];

const POKE_LINES = {
  christmas:  ['下雪啦，留点圣诞礼物预算 🎄', '绒球帽暖呼呼的，年末辛苦啦', '今天也要开心花钱呀 ✨'],
  newyear:    ['灯笼一晃，财运就来 🏮', '红围巾配小幽灵超显白', '新的一年，花得明白也花得痛快'],
  halloween:  ['不给糖就…帮你查重去漏 🎃', '幽灵本命节快乐！', '今晚别熬夜冲动下单哦'],
  payday:     ['发薪日快乐！今天你是大王 👑', '辛苦一整个月啦，奖励自己一点小开心 ✨', '新一期周期重新开始计啦'],
  latenight:  ['太晚啦，盖好小毯子早点睡 🌙', '深夜容易手滑，明天清醒再看购物车', 'zZz… 明天还要早起呢'],
  hat_smile:  ['今天状态超好 ✨', '花在喜欢的事情上才最值', '稳稳当当的一天'],
  headphones: ['戴上耳机，世界静音 🎧', '摸鱼五分钟，记账三秒钟', '下班路上注意安全呀'],
  sleepy:     ['早八好困…但账单我替你盯着 🥱', '漏记两天也没关系，慢慢来', '先去喝口热茶醒醒神吧'],
  coffee:     ['今天也辛苦啦 ☕', '这杯冰美式算正当续命', '累累的，但把账算清']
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
    budgetConfigured: false,
    theme: (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light',
    ghostOverride: 'auto',
    cycleMode: 'month',
    billingDay: 1,
    spendingCap: 0,
    spendingCapCents: 0,
    includeFixedInHero: false,
    baselineIncome: 0,
    baselineIncomeCents: 0,
    savingsGoal: 0,
    savingsGoalCents: 0,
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
    eveningReminderEnabled: true,
    eveningReminderHour: 21,
    learnedRules: {
      selfCardLast4s: [],
      essentialMerchants: ['盒马', '山姆', '永辉', '沃尔玛', '地铁', '乘车码', '停车', '泊车'],
      guardCategories: [],
      claimPatterns: []
    },
    recentAutoCaptures: [],
    transactions: []
  };
}

function createSampleState() {
  const s = createFreshState();
  s.onboarded = true;
  s.budgetConfigured = true;
  s.cycleMode = 'billing';
  s.billingDay = 5;
  s.spendingCap = 5000;
  s.spendingCapCents = 500000;
  s.includeFixedInHero = false;
  s.baselineIncome = 15000; s.baselineIncomeCents = 1500000;
  s.savingsGoal = 3000; s.savingsGoalCents = 300000;
  s.payday = 25;
  s.accounts = [
    { id: 'acc_wx',     name: '微信支付', last4: '', type: 'liquid', enabled: true, archived: false, initialBalance: 1680, initialBalanceCents: 168000, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
    { id: 'acc_alipay', name: '支付宝',   last4: '', type: 'liquid', enabled: true, archived: false, initialBalance: 520, initialBalanceCents: 52000, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
    { id: 'acc_debit',  name: '招行储蓄卡', last4: '6618', type: 'liquid', enabled: true, archived: false, initialBalance: 28600, initialBalanceCents: 2860000, reconciledBalanceCents: null, reconciledAt: null, verifiedAt: null },
    { id: 'acc_credit', name: '信用卡',   last4: '8821', type: 'credit', enabled: true, archived: false, bindNote: '微信默认绑卡', dueDay: 22, initialDebt: 920, initialDebtCents: 92000, reconciledBalanceCents: null, reconciledDebtCents: null, reconciledAt: null, verifiedAt: null }
  ];
  s.defaultAccountId = 'acc_credit';
  s.fixedBills = [
    { id: 'f1', name: '房租（含水电预留）', amount: 4200, amountCents: 420000, utilityReserve: 100, utilityReserveCents: 10000, cycle: 'monthly', dueDay: 19, paidThisMonth: false, paidMonths: {} },
    { id: 'f2', name: '视频年费会员', amount: 240, amountCents: 24000, utilityReserve: 0, utilityReserveCents: 0, cycle: 'yearly', dueDay: null, paidThisMonth: false, paidMonths: {} }
  ];
  const today = getTodayISO();
  s.transactions = [
    { id: 't1', kind: 'expense', source: 'manual', date: `${today} 08:42`, merchant: '瑞幸生椰拿铁', amount: 18, amountCents: 1800, category: '咖啡茶饮', accountId: 'acc_credit', feeling: 'essential', reflection: null },
    { id: 't_park', kind: 'expense', source: 'auto', date: `${shiftDaysISO(-1)} 18:35`, merchant: '写字楼地下停车场自动扣款', amount: 15, amountCents: 1500, category: '汽车出行', accountId: 'acc_alipay', feeling: 'essential', reflection: null },
    { id: 't2', kind: 'expense', source: 'manual', date: `${shiftDaysISO(-8)} 21:05`, merchant: '复古卫衣', amount: 268, amountCents: 26800, category: '网购服饰', accountId: 'acc_credit', feeling: 'try', reflection: null },
    { id: 't3', kind: 'expense', source: 'manual', date: `${shiftDaysISO(-10)} 19:30`, merchant: '和老友吃潮汕火锅 AA', amount: 156, amountCents: 15600, category: '餐饮美食', accountId: 'acc_credit', feeling: 'happy', reflection: 'worth' },
    { id: 't4', kind: 'expense', source: 'manual', date: `${shiftDaysISO(-14)} 22:18`, merchant: '网红针织开衫', amount: 229, amountCents: 22900, category: '网购服饰', accountId: 'acc_credit', feeling: 'try', reflection: 'dust', dustReason: '实物不符' }
  ];
  return s;
}

function normalizeStateInPlace(s) {
  if (!s || typeof s !== 'object') return createFreshState();
  s.schemaVersion = SCHEMA_VERSION;
  s.rev = Number.isSafeInteger(s.rev) ? s.rev : 0;
  if (s.budgetConfigured === undefined) s.budgetConfigured = false;
  if (s.theme !== 'light' && s.theme !== 'dark') {
    s.theme = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  if (!['month', 'payday', 'billing'].includes(s.cycleMode)) s.cycleMode = 'month';
  s.billingDay = Math.min(31, Math.max(1, parseInt(s.billingDay, 10) || 1));
  s.includeFixedInHero = Boolean(s.includeFixedInHero);

  s.spendingCapCents = typeof s.spendingCapCents === 'number' && s.spendingCap === centsToYuan(s.spendingCapCents)
    ? s.spendingCapCents
    : toCents(s.spendingCap ?? 0, 0);
  if (s.spendingCapCents < 0) s.spendingCapCents = 0;
  s.spendingCap = centsToYuan(s.spendingCapCents);

  s.baselineIncomeCents = typeof s.baselineIncomeCents === 'number' && s.baselineIncome === centsToYuan(s.baselineIncomeCents)
    ? s.baselineIncomeCents
    : toCents(s.baselineIncome ?? 0, 0);
  s.baselineIncome = centsToYuan(s.baselineIncomeCents);

  s.savingsGoalCents = typeof s.savingsGoalCents === 'number' && s.savingsGoal === centsToYuan(s.savingsGoalCents)
    ? s.savingsGoalCents
    : toCents(s.savingsGoal ?? 0, 0);
  s.savingsGoal = centsToYuan(s.savingsGoalCents);

  s.guardThresholdCents = typeof s.guardThresholdCents === 'number' && s.guardThreshold === centsToYuan(s.guardThresholdCents)
    ? s.guardThresholdCents
    : toCents(s.guardThreshold ?? 150, 15000);
  s.guardThreshold = centsToYuan(s.guardThresholdCents);

  s.payday = Math.min(31, Math.max(1, parseInt(s.payday, 10) || 15));

  // Keep daily wardrobe pure: if ghostOverride was a legacy festival skin when not in its window, revert to 'auto'
  const validDailyIds = new Set(GHOST_DAILY_THEMES.map(g => g.id));
  if (s.ghostOverride && !validDailyIds.has(s.ghostOverride)) {
    s.ghostOverride = 'auto';
  }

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
  if (!Array.isArray(s.learnedRules.essentialMerchants)) s.learnedRules.essentialMerchants = ['盒马', '山姆', '永辉', '沃尔玛', '地铁', '乘车码', '停车', '泊车'];
  if (!Array.isArray(s.learnedRules.guardCategories)) s.learnedRules.guardCategories = [];
  if (!Array.isArray(s.learnedRules.claimPatterns)) s.learnedRules.claimPatterns = [];
  if (typeof s.eveningReminderEnabled !== 'boolean') s.eveningReminderEnabled = true;
  if (typeof s.eveningReminderHour !== 'number' || s.eveningReminderHour < 18 || s.eveningReminderHour > 23) s.eveningReminderHour = 21;
  s.learnedRules.guardCategories.forEach(g => {
    if (g && g.category) g.category = normalizeCategory(g.category);
  });

  if (!Array.isArray(s.recentAutoCaptures)) s.recentAutoCaptures = [];
  if (s.recentAutoCaptures.length > 30) s.recentAutoCaptures = s.recentAutoCaptures.slice(0, 30);

  if (!Array.isArray(s.transactions)) s.transactions = [];
  s.transactions.forEach(t => {
    t.amountCents = typeof t.amountCents === 'number' && t.amount === centsToYuan(t.amountCents)
      ? t.amountCents
      : toCents(t.amount ?? 0, 0);
    t.amount = centsToYuan(t.amountCents);
    if (t.kind === 'expense') {
      t.category = normalizeCategory(t.category);
      t.feeling = normalizeFeeling(t.feeling);
    }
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
  if (!raw) {
    // Support optional private personal APK preset on first launch (never overwrites existing ledger!)
    try {
      const presetRaw = typeof window !== 'undefined' && window.GhostAndroid && typeof window.GhostAndroid.getBundledPersonalPresetJson === 'function'
        ? window.GhostAndroid.getBundledPersonalPresetJson()
        : '';
      if (presetRaw && presetRaw.trim().startsWith('{')) {
        const parsedPreset = JSON.parse(presetRaw);
        if (validateBackupObject(parsedPreset).ok) {
          const hydrated = normalizeStateInPlace(parsedPreset);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated)); } catch (e2) {}
          return hydrated;
        }
      }
    } catch (e) {}
    return createFreshState();
  }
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
  if (typeof scheduleSilentAndroidAutoBackup === 'function') {
    scheduleSilentAndroidAutoBackup();
  }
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
  pendingDustReasonTxId = null;
  updateDemoBanner();
  renderAll();
}

function exitDemoMode() {
  if (!isDemoMode) return;
  isDemoMode = false;
  state = realLedgerBackup ? normalizeStateInPlace(realLedgerBackup) : loadState();
  realLedgerBackup = null;
  stagingResult = null;
  pendingDustReasonTxId = null;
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
  pendingDustReasonTxId = null;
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
      pendingDustReasonTxId = null; stagingResult = null; lastImportSnapshot = null;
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
        el('strong', null, `保留你的 ${accCount} 个账户、周期/花销上限、固定刚需和本地规则`),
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
  return {
    accounts: structuredClone(src.accounts),
    defaultAccountId: src.defaultAccountId,
    cycleMode: src.cycleMode || 'month',
    billingDay: src.billingDay || 1,
    spendingCap: src.spendingCap > 0 ? String(src.spendingCap) : '',
    baselineIncome: src.baselineIncome,
    savingsGoal: src.savingsGoal,
    payday: src.payday,
    budgetConfigured: src.onboarded ? src.spendingCapCents > 0 : false,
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
function getActiveFestivalSkin(now = new Date()) {
  const month = now.getMonth() + 1, day = now.getDate();
  const clampedPayday = Math.min(Number(state.payday || 15), daysInMonth(now.getFullYear(), month));
  if (day === clampedPayday) return { skin: 'payday', badge: '👑 发薪日限定', isFestival: true };
  if (month === 12 && day >= 15 && day <= 26) return { skin: 'christmas', badge: '🎄 圣诞季限定', isFestival: true };
  if ((month === 1 && day <= 5) || (month === 1 && day >= 25) || (month === 2 && day <= 15)) return { skin: 'newyear', badge: '🏮 新年限定', isFestival: true };
  if ((month === 10 && day >= 25) || (month === 11 && day <= 2)) return { skin: 'halloween', badge: '🎃 万圣节限定', isFestival: true };
  return null;
}

function resolveActiveGhostSkin() {
  const festival = getActiveFestivalSkin();
  if (state.ghostOverride && state.ghostOverride !== 'auto') {
    const f = GHOST_DAILY_THEMES.find(x => x.id === state.ghostOverride);
    if (f) return { skin: f.id, badge: f.label, isFestival: false };
  }
  if (festival) return festival;
  const hour = new Date().getHours();
  if (hour >= 23 || hour < 6) return { skin: 'latenight', badge: '🌙 深夜小毯子', isFestival: false };
  if (hour >= 6 && hour < 10) return { skin: 'sleepy', badge: '🥱 早八困困', isFestival: false };
  if (hour >= 10 && hour < 15) return { skin: 'coffee', badge: '☕ 冰美式打工', isFestival: false };
  if (hour >= 15 && hour < 19) return { skin: 'headphones', badge: '🎧 摸鱼戴耳机', isFestival: false };
  return { skin: 'hat_smile', badge: '✨ 元气小尖帽', isFestival: false };
}

function createGhostSVGElement(skin = 'coffee', size = 132) {
  const bgParticles = [];
  const backAcc = [];
  const frontAcc = [];
  let eyes = null;
  let mouth = null;
  let leftPaw = svgEl('path', { d: 'M18.5 46.5C15.8 48.2 16 51.6 19.2 52.2', fill: 'var(--ghost-body)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  let rightPaw = svgEl('path', { d: 'M61.5 46.5C64.2 48.2 64 51.6 60.8 52.2', fill: 'var(--ghost-body)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });

  // Soft expressive eyes & accessories per skin
  if (skin === 'christmas') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27.5 41Q31.5 36.2 35.5 41', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M44.5 41Q48.5 36.2 52.5 41', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.8 47.5Q40 51.3 43.2 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    frontAcc.push(svgEl('g', { class: 'pom-wiggle' },
      svgEl('path', { d: 'M23.5 23.5C28 9.5 44 6.5 55.5 14.5L59 22L23.5 23.5Z', fill: '#C85E5E', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      svgEl('rect', { x: '21.5', y: '20.5', width: '36', height: '6.4', rx: '3.2', fill: '#FFFFFF', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' }),
      svgEl('circle', { cx: '60', cy: '22', r: '4', fill: '#FFFFFF', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' })
    ));
    bgParticles.push(
      svgEl('circle', { class: 'snow-1', cx: '13', cy: '18', r: '2.1', fill: 'var(--accent-lavender)', opacity: '0.72' }),
      svgEl('circle', { class: 'snow-2', cx: '68', cy: '14', r: '1.9', fill: 'var(--accent-sage)', opacity: '0.78' }),
      svgEl('circle', { class: 'snow-3', cx: '19', cy: '36', r: '1.5', fill: 'var(--accent-lavender)', opacity: '0.58' })
    );
  } else if (skin === 'newyear') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27.5 41Q31.5 36.2 35.5 41', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M44.5 41Q48.5 36.2 52.5 41', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.8 47.5Q40 51.3 43.2 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    frontAcc.push(
      svgEl('path', { d: 'M18.5 51.5Q40 56.5 61.5 51.5V56.8Q40 61.5 18.5 56.8Z', fill: '#CA5B54', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6' }),
      svgEl('path', { d: 'M47.5 54.5L51.5 65.5L45.5 65.5L42.5 55.5Z', fill: '#CA5B54', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5', 'stroke-linejoin': 'round' }),
      svgEl('g', { class: 'lantern-sway' },
        svgEl('line', { x1: '67', y1: '21', x2: '67', y2: '26.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5' }),
        svgEl('ellipse', { cx: '67', cy: '33.5', rx: '5.8', ry: '6.8', fill: '#CA5B54', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.5' }),
        svgEl('line', { x1: '67', y1: '40.5', x2: '67', y2: '46', stroke: '#E0B462', 'stroke-width': '2', 'stroke-linecap': 'round' })
      )
    );
    bgParticles.push(svgEl('path', { class: 'glow-pulse', d: 'M14 23L15.3 26.2L18.5 27.5L15.3 28.8L14 32L12.7 28.8L9.5 27.5L12.7 26.2Z', fill: '#E0B462' }));
  } else if (skin === 'halloween') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('circle', { cx: '31.5', cy: '40.5', r: '2.5', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '30.7', cy: '39.6', r: '0.8', fill: '#FFFFFF' }),
      svgEl('circle', { cx: '48.5', cy: '40.5', r: '2.5', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '47.7', cy: '39.6', r: '0.8', fill: '#FFFFFF' })
    );
    mouth = svgEl('path', { d: 'M37 47.8Q40 50.6 43 47.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' });
    frontAcc.push(
      svgEl('path', { d: 'M27 20L39.5 4.5L51 20Z', fill: '#574B78', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      svgEl('ellipse', { cx: '39.5', cy: '20.5', rx: '15.5', ry: '3.2', fill: '#574B78', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8' }),
      svgEl('g', { transform: 'translate(55, 46)' },
        svgEl('circle', { class: 'glow-pulse', cx: '9', cy: '10.5', r: '10', fill: '#E39D5B', opacity: '0.28' }),
        svgEl('ellipse', { cx: '9', cy: '10.5', rx: '7.2', ry: '6', fill: '#DE854E', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6' }),
        svgEl('path', { d: 'M9 4.5L10.2 1.8', stroke: 'var(--accent-sage)', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      )
    );
  } else if (skin === 'payday') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M31.5 36.5L32.8 39.8L36 41L32.8 42.2L31.5 45.5L30.2 42.2L27 41L30.2 39.8Z', fill: 'var(--accent-amber)' }),
      svgEl('path', { d: 'M48.5 36.5L49.8 39.8L53 41L49.8 42.2L48.5 45.5L47.2 42.2L44 41L47.2 39.8Z', fill: 'var(--accent-amber)' })
    );
    mouth = svgEl('path', { d: 'M36 47.8Q40 52.5 44 47.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' });
    frontAcc.push(svgEl('g', { class: 'glow-pulse' },
      svgEl('path', { d: 'M28.5 19.5L30.8 9.2L36.8 14.5L40 7L43.2 14.5L49.2 9.2L51.5 19.5Z', fill: '#E8BD5F', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' })
    ));
    bgParticles.push(
      svgEl('circle', { class: 'snow-1', cx: '14', cy: '18', r: '2.1', fill: '#E8BD5F' }),
      svgEl('circle', { class: 'snow-2', cx: '67', cy: '16', r: '2.1', fill: 'var(--accent-sage)' })
    );
  } else if (skin === 'latenight') {
    eyes = svgEl('g', null,
      svgEl('path', { d: 'M27.5 41.2Q31.5 43.4 35.5 41.2', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M44.5 41.2Q48.5 43.4 52.5 41.2', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('ellipse', { cx: '40', cy: '48.5', rx: '2.1', ry: '1.7', fill: 'var(--ghost-blush)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.6' });
    frontAcc.push(
      svgEl('path', { d: 'M17.5 50.5Q40 45 62.5 50.5V63.5Q40 59.5 17.5 63.5Z', fill: 'var(--accent-sage)', opacity: '0.35' }),
      svgEl('path', { d: 'M17.5 50.5Q40 45 62.5 50.5', stroke: 'var(--accent-sage)', 'stroke-width': '1.5', 'stroke-dasharray': '3 3', fill: 'none', opacity: '0.65' }),
      svgEl('path', { class: 'glow-pulse', d: 'M62 16A6 6 0 1 0 68 23A4.8 4.8 0 1 1 62 16Z', fill: 'var(--accent-amber)' })
    );
    bgParticles.push(
      svgEl('text', { class: 'zzz-1', x: '56', y: '36', 'font-size': '9', 'font-weight': '600', fill: 'var(--accent-lavender)' }, 'z'),
      svgEl('text', { class: 'zzz-2', x: '62', y: '27', 'font-size': '11', 'font-weight': '600', fill: 'var(--accent-lavender)' }, 'Z')
    );
  } else if (skin === 'headphones') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27.8 40.8Q31.5 37 35.2 40.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.2', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('circle', { cx: '48.5', cy: '40.2', r: '2.3', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '47.7', cy: '39.4', r: '0.75', fill: '#FFFFFF' })
    );
    mouth = svgEl('path', { d: 'M37.2 47.6Q40 50.3 42.8 47.6', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linecap': 'round', fill: 'none' });
    backAcc.push(svgEl('path', { d: 'M18 39C18 20.5 28 12.5 40 12.5C52 12.5 62 20.5 62 39', stroke: 'var(--accent-lavender)', 'stroke-width': '3.4', 'stroke-linecap': 'round', fill: 'none' }));
    frontAcc.push(
      svgEl('rect', { x: '13.5', y: '34.5', width: '6.5', height: '12', rx: '3.2', fill: 'var(--accent-sage)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' }),
      svgEl('rect', { x: '60', y: '34.5', width: '6.5', height: '12', rx: '3.2', fill: 'var(--accent-sage)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' })
    );
    bgParticles.push(
      svgEl('text', { class: 'note-1', x: '64', y: '26', 'font-size': '10', 'font-weight': '700', fill: 'var(--accent-lavender)' }, '♪'),
      svgEl('text', { class: 'note-2', x: '10', y: '25', 'font-size': '9', 'font-weight': '700', fill: 'var(--accent-sage)' }, '♫')
    );
  } else if (skin === 'sleepy') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 39.2Q31.5 38.2 35.5 39.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M44.5 39.8Q48.5 38.2 53 39.2', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('circle', { cx: '31.5', cy: '42', r: '1.8', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '48.5', cy: '42', r: '1.8', fill: 'var(--ghost-stroke)' })
    );
    mouth = svgEl('ellipse', { cx: '40', cy: '49', rx: '2.6', ry: '2.2', fill: 'var(--accent-warm-soft)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7' });
    leftPaw = svgEl('path', { d: 'M22 49C25 46.5 29.5 47.5 31.5 50.5', fill: 'var(--ghost-body)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linecap': 'round' });
    bgParticles.push(
      svgEl('circle', { class: 'zzz-1', cx: '61', cy: '31', r: '2.5', fill: 'var(--accent-lavender-soft)', stroke: 'var(--accent-lavender)', 'stroke-width': '1.2' }),
      svgEl('circle', { class: 'zzz-2', cx: '66', cy: '23', r: '3.6', fill: 'var(--accent-lavender-soft)', stroke: 'var(--accent-lavender)', 'stroke-width': '1.2' })
    );
  } else if (skin === 'hat_smile') {
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27.5 40.8Q31.5 36 35.5 40.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' }),
      svgEl('path', { d: 'M44.5 40.8Q48.5 36 52.5 40.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.3', 'stroke-linecap': 'round', fill: 'none' })
    );
    mouth = svgEl('path', { d: 'M36.5 47.5Q40 51.6 43.5 47.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round', fill: 'none' });
    frontAcc.push(
      svgEl('path', { d: 'M30.5 18.5L41 5.5L49.5 18.5Z', fill: 'var(--accent-sage)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }),
      svgEl('circle', { cx: '41', cy: '4.8', r: '2.5', fill: 'var(--accent-warm)' })
    );
    bgParticles.push(svgEl('path', { class: 'glow-pulse', d: 'M66 24L67.3 27.2L70.5 28.5L67.3 29.8L66 33L64.7 29.8L61.5 28.5L64.7 27.2Z', fill: 'var(--accent-amber)' }));
  } else {
    // Default 'coffee': tired-but-caring worker ghost holding iced Americano
    eyes = svgEl('g', { class: 'ghost-eyes' },
      svgEl('path', { d: 'M27 38.8H35.5', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
      svgEl('path', { d: 'M44.5 38.8H53', stroke: 'var(--ghost-stroke)', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
      svgEl('circle', { cx: '31.2', cy: '41.6', r: '2.1', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '30.5', cy: '40.8', r: '0.65', fill: '#FFFFFF' }),
      svgEl('circle', { cx: '48.8', cy: '41.6', r: '2.1', fill: 'var(--ghost-stroke)' }),
      svgEl('circle', { cx: '48.1', cy: '40.8', r: '0.65', fill: '#FFFFFF' })
    );
    mouth = svgEl('path', { d: 'M37.5 48.2Q40 49.8 42.5 48.2', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.9', 'stroke-linecap': 'round', fill: 'none' });
    rightPaw = svgEl('path', { d: 'M59.5 47.5C61.8 49.5 60.5 53 57.5 52.8', fill: 'var(--ghost-body)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
    frontAcc.push(svgEl('g', { transform: 'translate(56.5, 42.5)' },
      svgEl('path', { d: 'M2 5L4.2 18H12.8L15 5H2Z', fill: 'var(--bg-card)', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7', 'stroke-linejoin': 'round' }),
      svgEl('path', { d: 'M3.4 10H13.6L12.8 18H4.2L3.4 10Z', fill: '#8B6854', opacity: '0.68' }),
      svgEl('rect', { x: '6', y: '11.2', width: '2.4', height: '2.4', rx: '0.5', fill: '#FFFFFF', opacity: '0.75' }),
      svgEl('rect', { x: '9.4', y: '12.6', width: '2.2', height: '2.2', rx: '0.5', fill: '#FFFFFF', opacity: '0.65' }),
      svgEl('path', { d: 'M1.2 5H15.8', stroke: 'var(--ghost-stroke)', 'stroke-width': '1.7', 'stroke-linecap': 'round' }),
      svgEl('path', { d: 'M9.5 5L11.2 -0.5', stroke: 'var(--accent-sage)', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
    ));
  }

  // Soft tiny worker necktie (subtle & cozy)
  const tie = (skin !== 'newyear' && skin !== 'latenight')
    ? svgEl('path', { d: 'M40 53.5L38 58.6L40 61L42 58.6L40 53.5Z', fill: 'var(--accent-sage)', opacity: '0.88' })
    : null;

  return svgEl('svg', { viewBox: '0 0 80 80', width: size, height: size, class: 'ghost-float', fill: 'none', 'aria-hidden': 'true' },
    bgParticles,
    svgEl('ellipse', { class: 'ghost-shadow', cx: '40', cy: '73', rx: '17', ry: '3.2', fill: 'var(--ghost-shadow)' }),
    backAcc,
    // Plump squishy cloud-spirit body
    svgEl('path', {
      d: 'M18.5 61.5C18 52 17.5 43.5 18 35.5C18.6 22.8 27.6 15 40 15C52.4 15 61.4 22.8 62 35.5C62.5 43.5 62 52 61.5 61.5C61.3 64.5 57.6 65.2 55.2 63.3C52.8 61.4 50.4 61.4 48 63.6C45.6 65.8 42.6 62 40 62C37.4 62 34.4 65.8 32 63.6C29.6 61.4 27.2 61.4 24.8 63.3C22.4 65.2 18.7 64.5 18.5 61.5Z',
      fill: 'var(--ghost-body)',
      stroke: 'var(--ghost-stroke)',
      'stroke-width': '2.1',
      'stroke-linejoin': 'round'
    }),
    // Soft luminous top-left gloss crescent for dimensional warmth
    svgEl('path', { d: 'M24.5 31C25.5 24 30.5 19.5 37 18.8', stroke: '#FFFFFF', 'stroke-width': '2.4', 'stroke-linecap': 'round', opacity: '0.68' }),
    // Soft pastel rosy cheeks
    svgEl('ellipse', { class: 'glow-pulse', cx: '25.8', cy: '45.5', rx: '3.8', ry: '2.1', fill: 'var(--ghost-blush)', opacity: '0.88' }),
    svgEl('ellipse', { class: 'glow-pulse', cx: '54.2', cy: '45.5', rx: '3.8', ry: '2.1', fill: 'var(--ghost-blush)', opacity: '0.88' }),
    eyes,
    mouth,
    tie,
    leftPaw,
    rightPaw,
    frontAcc
  );
}

let bubbleTimer = null;
function showGhostBubble(text) {
  const b = document.getElementById('ghostBubble');
  if (!b) return;
  b.textContent = text;
  b.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => {
    bubbleTimer = null;
    if (currentTab === 'home') renderHome();
  }, 3600);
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
  const activeFest = getActiveFestivalSkin();

  const dailyGrid = el('div', { className: 'grid-3-fixed', style: 'gap:8px;' },
    GHOST_DAILY_THEMES.map(g => {
      const on = state.ghostOverride === g.id;
      const previewSkin = g.id === 'auto' ? (activeFest ? activeFest.skin : 'coffee') : g.id;
      return el('button', {
        type: 'button',
        className: `wardrobe-card btn-tactile ${on ? 'active' : ''}`,
        onClick: () => {
          if (commitMutation(s => { s.ghostOverride = g.id; })) {
            renderHome();
            closeModal();
            triggerGhostMotion();
            showGhostBubble(g.id === 'auto' ? '已切回自动随作息与节日换装 ✨' : `已换上「${g.short}」`);
          }
        }
      },
        createGhostSVGElement(previewSkin, 52),
        el('div', { className: 'text-2xs font-medium' }, g.short)
      );
    })
  );

  const festGrid = el('div', { className: 'grid-2-fixed', style: 'gap:8px;' },
    GHOST_FESTIVAL_THEMES.map(f => {
      const inWindow = activeFest && activeFest.skin === f.id;
      return el('button', {
        type: 'button',
        className: `wardrobe-card btn-tactile ${inWindow ? 'active' : 'festival-locked'}`,
        onClick: () => {
          if (inWindow) {
            if (commitMutation(s => { s.ghostOverride = 'auto'; })) {
              renderHome();
              closeModal();
              triggerGhostMotion();
              showGhostBubble(`${f.label} 当季自动出场中 ✨`);
            }
          } else {
            showToast(`${f.label} 将在「${f.windowText}」惊喜出场，保留节日仪式感 ✨`);
          }
        }
      },
        createGhostSVGElement(f.id, 52),
        el('div', { className: 'text-2xs font-medium' }, f.label),
        el('div', { className: 'text-2xs text-muted', style: 'font-size:10px;' }, inWindow ? '当季生效中 ✨' : f.windowText)
      );
    })
  );

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, '小幽灵衣柜'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'stack-sm' },
      el('div', { className: 'row-between text-xs' },
        el('span', { className: 'font-semibold text-sub' }, '日常装扮（随时可换）'),
        el('span', { className: 'text-2xs text-muted' }, '选「自动」可触发节日限定')
      ),
      dailyGrid
    ),
    el('div', { className: 'stack-sm', style: 'padding-top:6px; border-top:1px solid var(--border-hairline);' },
      el('div', { className: 'row-between text-xs' },
        el('span', { className: 'font-semibold text-sub' }, '节日限定纪念册'),
        el('span', { className: 'text-2xs text-muted' }, '限时自动惊喜出场')
      ),
      festGrid
    )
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
    const capInput = el('input', {
      id: 'obCap',
      type: 'number',
      min: '0',
      step: '1',
      placeholder: '可不填，如 5000',
      value: d.spendingCap || '',
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:128px; text-align:right; color:var(--accent-sage);',
      onInput: (e) => { d.spendingCap = e.target.value; }
    });
    const payInput = el('input', {
      id: 'obPay',
      type: 'number',
      min: '1',
      max: '31',
      value: String(d.payday || 15),
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:84px; text-align:right;',
      onInput: (e) => { d.payday = e.target.value; }
    });
    const billInput = el('input', {
      id: 'obBillDay',
      type: 'number',
      min: '1',
      max: '31',
      value: String(d.billingDay || 1),
      className: 'text-sm font-semibold tabular-nums',
      style: 'width:84px; text-align:right;',
      onInput: (e) => { d.billingDay = e.target.value; }
    });

    const cycleChoices = [
      { id: 'month', label: '自然月（1号起）' },
      { id: 'payday', label: '发薪日起算' },
      { id: 'billing', label: '信用卡账单日起' }
    ];

    box.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' },
          el('div', { style: 'font-size:18px; font-weight:600;' }, '首页按什么周期统计已花？'),
          el('div', { className: 'text-xs text-sub' }, '无需填写工资或银行卡余额！选一个最顺手的周期，花销上限可随时设或跳过。')
        ),
        el('div', { className: 'row-wrap', style: 'gap:6px;' },
          cycleChoices.map(c => {
            const on = (d.cycleMode || 'month') === c.id;
            return el('button', {
              type: 'button',
              className: 'pill-btn btn-tactile',
              style: {
                backgroundColor: on ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)',
                borderColor: on ? 'var(--accent-lavender)' : 'var(--border-hairline)',
                color: on ? 'var(--accent-lavender)' : 'var(--text-sub)'
              },
              onClick: () => { d.cycleMode = c.id; renderOnboarding(); }
            }, c.label);
          })
        ),
        el('div', { className: 'stack-sm' },
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', { style: 'color:var(--accent-sage); font-weight:500;' }, '每期花销上限（可选）'), capInput),
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', null, '发薪日（每月几号）'), payInput),
          el('div', { className: 'subtle-row row-between text-xs' }, el('span', null, '信用卡账单日（每月几号）'), billInput)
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
          onClick: () => { d.spendingCap = ''; obStep = 4; renderOnboarding(); }
        }, '暂不设花销上限，直接下一步 →')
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
          el('div', { className: 'text-xs text-sub' }, '房租/水电预留可交后改实付；首页可一键切换“计入/另计固定刚需”。')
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
  const cRaw = document.getElementById('obCap')?.value?.trim() ?? '';
  const pRaw = parseInt(document.getElementById('obPay')?.value, 10);
  const bRaw = parseInt(document.getElementById('obBillDay')?.value, 10);
  d.spendingCap = cRaw;
  if (pRaw >= 1 && pRaw <= 31) d.payday = pRaw;
  if (bRaw >= 1 && bRaw <= 31) d.billingDay = bRaw;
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

  const capParsed = parseDecimalToCentsStrict(d.spendingCap || '0', false);
  const capCents = capParsed.cents && capParsed.cents > 0 ? capParsed.cents : 0;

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
    s.cycleMode = ['month', 'payday', 'billing'].includes(d.cycleMode) ? d.cycleMode : 'month';
    s.spendingCapCents = capCents;
    s.spendingCap = centsToYuan(capCents);
    s.budgetConfigured = capCents > 0;
    const p = parseInt(d.payday, 10);
    if (p >= 1 && p <= 31) s.payday = p;
    const bd = parseInt(d.billingDay, 10);
    if (bd >= 1 && bd <= 31) s.billingDay = bd;
    s.fixedBills = nextFixed;
    s.onboarded = true;
  });
  if (!ok) return;

  isOnboardingReplay = false;
  obDraft = null;
  obTempFixed = [];
  renderAll();
  setTimeout(() => showGhostBubble('准备好啦，随手记一笔或连记几笔试试吧'), 220);
}

// ==================== METRICS, CYCLE WINDOW, EXACT AMORTIZATION & SNAPSHOT BALANCES ====================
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
  if (b.paidThisMonth && !b.paidMonthKey) return true;
  return monthExpenses.some(tx => doesTxMatchFixedBill(tx, b));
}

function isTxAfterSnapshot(tx, reconciledAt) {
  if (!reconciledAt) return true;
  const txDate = (tx.createdAtAfterReconcile || tx.date || '').trim();
  const snapDate = reconciledAt.trim();
  if (txDate.length === 10) return txDate > snapDate.slice(0, 10);
  return txDate > snapDate;
}

function computeSpendingCycleWindow(nowDate, cycleMode, paydayNum, billingDayNum) {
  const pad = n => String(n).padStart(2, '0');
  const y = nowDate.getFullYear();
  const m1 = nowDate.getMonth() + 1;
  const todayDay = nowDate.getDate();

  const fmtISO = (yy, mm, dd) => `${yy}-${pad(mm)}-${pad(dd)}`;
  const fmtShort = (iso) => `${iso.slice(5, 7)}.${iso.slice(8, 10)}`;

  if (cycleMode !== 'payday' && cycleMode !== 'billing') {
    const startISO = fmtISO(y, m1, 1);
    const endISO = fmtISO(y, m1, daysInMonth(y, m1));
    return {
      mode: 'month',
      title: '本月已花',
      startISO,
      endISO,
      rangeLabel: `${fmtShort(startISO)} – ${fmtShort(endISO)}`
    };
  }

  const anchorDay = Math.min(31, Math.max(1, Number(cycleMode === 'payday' ? paydayNum : billingDayNum) || 1));
  const thisMonthAnchor = Math.min(anchorDay, daysInMonth(y, m1));
  let sy = y, sm = m1, sd = thisMonthAnchor;
  let ey, em, ed;

  if (todayDay >= thisMonthAnchor) {
    // Current cycle started this month on anchorDay, ends 1 day before next month's anchorDay
    const ny = m1 === 12 ? y + 1 : y;
    const nm = m1 === 12 ? 1 : m1 + 1;
    const nextAnchor = Math.min(anchorDay, daysInMonth(ny, nm));
    const endDate = new Date(Date.UTC(ny, nm - 1, nextAnchor) - 86400000);
    ey = endDate.getUTCFullYear(); em = endDate.getUTCMonth() + 1; ed = endDate.getUTCDate();
  } else {
    // Current cycle started last month on anchorDay, ends 1 day before this month's anchorDay
    const py = m1 === 1 ? y - 1 : y;
    const pm = m1 === 1 ? 12 : m1 - 1;
    sy = py; sm = pm; sd = Math.min(anchorDay, daysInMonth(py, pm));
    const endDate = new Date(Date.UTC(y, m1 - 1, thisMonthAnchor) - 86400000);
    ey = endDate.getUTCFullYear(); em = endDate.getUTCMonth() + 1; ed = endDate.getUTCDate();
  }

  const startISO = fmtISO(sy, sm, sd);
  const endISO = fmtISO(ey, em, ed);
  return {
    mode: cycleMode,
    title: cycleMode === 'payday' ? '本发薪周期已花' : '本账单周期已花',
    startISO,
    endISO,
    rangeLabel: `${fmtShort(startISO)} – ${fmtShort(endISO)}`
  };
}

function getMetrics() {
  normalizeStateInPlace(state);
  const now = new Date();
  const month1Based = now.getMonth() + 1;
  const todayStr = getTodayISO();
  const nowMonthPrefix = todayStr.slice(0, 7);

  const expenses = state.transactions.filter(t => t.kind === 'expense');
  const monthExpenses = expenses.filter(t => (t.date || '').startsWith(nowMonthPrefix));

  const cycle = computeSpendingCycleWindow(now, state.cycleMode || 'month', state.payday, state.billingDay);
  const cycleExpenses = expenses.filter(t => {
    const d = (t.date || '').slice(0, 10);
    return d >= cycle.startISO && d <= cycle.endISO;
  });

  // Prevent double-deducting fixed bills that are already present as actual expense transactions in the cycle!
  const matchedFixedTxIds = new Set();
  let unpaidFixedReserveCents = 0;
  let effectiveFixedCents = 0;
  state.fixedBills.forEach(b => {
    const plannedCents = getFixedMonthlyCostCents(b, month1Based);
    const matchingTx = cycleExpenses.find(tx => !matchedFixedTxIds.has(tx.id) && doesTxMatchFixedBill(tx, b));
    if (matchingTx) {
      matchedFixedTxIds.add(matchingTx.id);
      const paidOverride = b.paidMonths?.[nowMonthPrefix];
      if (paidOverride && typeof paidOverride.extraUtilityCents === 'number') {
        effectiveFixedCents += paidOverride.extraUtilityCents;
        unpaidFixedReserveCents += paidOverride.extraUtilityCents;
      }
    } else if (b.paidMonths && b.paidMonths[nowMonthPrefix]) {
      const act = Number(b.paidMonths[nowMonthPrefix].actualCents ?? plannedCents);
      effectiveFixedCents += act;
      unpaidFixedReserveCents += act;
    } else {
      effectiveFixedCents += plannedCents;
      unpaidFixedReserveCents += plannedCents;
    }
  });

  const plannedFixedTotalCents = state.fixedBills.reduce((s, b) => s + getFixedMonthlyCostCents(b, month1Based), 0);
  const spentTotalCents = monthExpenses.reduce((s, t) => s + txCents(t), 0);
  const cycleSpentCents = cycleExpenses.reduce((s, t) => s + txCents(t), 0);
  const heroSpentCents = state.includeFixedInHero ? (cycleSpentCents + unpaidFixedReserveCents) : cycleSpentCents;
  const disposableCents = state.baselineIncomeCents - effectiveFixedCents - state.savingsGoalCents - spentTotalCents;

  const { daysToPayday, isPaydayToday, safeDivisorDays } = computePaydayDistance(now, state.payday);
  const todayTxs = expenses.filter(t => (t.date || '').startsWith(todayStr));
  const todaySpentCents = todayTxs.reduce((s, t) => s + txCents(t), 0);
  const todayCount = todayTxs.length;

  const capCents = state.spendingCapCents || 0;
  const remainingCapCents = capCents > 0 ? (capCents - heroSpentCents) : 0;
  const dailySafeCents = capCents > 0
    ? Math.max(0, Math.round((remainingCapCents + todaySpentCents) / Math.max(1, safeDivisorDays)))
    : 0;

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
    cycle,
    cycleSpentCents,
    cycleCount: cycleExpenses.length,
    heroSpentCents,
    unpaidFixedReserveCents,
    fixedTotalCents: plannedFixedTotalCents,
    fixedTotal: centsToYuan(plannedFixedTotalCents),
    effectiveFixedCents,
    spentTotalCents,
    spentTotal: centsToYuan(spentTotalCents),
    disposableCents,
    disposable: centsToYuan(disposableCents),
    capCents,
    remainingCapCents,
    daysToPayday,
    isPaydayToday,
    dailySafeCents,
    dailySafe: centsToYuan(dailySafeCents),
    todaySpentCents,
    todaySpent: centsToYuan(todaySpentCents),
    todayCount,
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
  if (/顺易通|捷停车|停车|汽车|小米汽车|小米景明|车险|财产保险|保险|加油|石化|石油|充电|ETC|高速|地铁|乘车码|公交|一卡通|滴滴|打车|高德|曹操|12306|铁路|航空|机票|携程|飞猪|去哪儿|通勤/i.test(s)) return '交通出行';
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

  // Explicit user tap pill or explicit emotion keywords; default is calm unselected ('neutral') unless essential merchant
  let feeling = draftFeelingOverride ? normalizeFeeling(draftFeelingOverride) : null;
  if (!feeling) {
    if (/挺值|超值|值得|开心|好吃|喜欢|太爽|满足/.test(raw)) feeling = 'happy';
    else if (/试试看|拿不准|盲买|种草|冲动|碰运气/.test(raw)) feeling = 'try';
    else if (state.learnedRules.essentialMerchants.some(kw => raw.includes(kw))) feeling = 'essential';
    else feeling = 'neutral';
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

// Smart multi-item parser ("地铁6 午饭28 奶茶18" or "停车15，午饭35，咖啡18")
function parseQuickInputBatch(text) {
  const raw = (text || '').trim();
  if (!raw) return null;
  // Never split explicit transfer / repayment sentences
  if (/还信用卡|还花呗|信用卡还款|转到|转入|转至|转给|互转|提现/.test(raw)) {
    return { mode: 'single', item: parseQuickInput(raw) };
  }

  // Try splitting by explicit punctuation first (comma, semicolon, Chinese pause, newline, plus)
  let chunks = raw.split(/[，,；;、\n+]+/).map(s => s.trim()).filter(Boolean);
  if (chunks.length < 2) {
    // Try space-separated pairs where EACH token itself contains both text AND a price (e.g. "地铁6 午饭28 奶茶18")
    const spaceTokens = raw.split(/\s+/).filter(Boolean);
    if (spaceTokens.length >= 2 && spaceTokens.every(tok => /[\u4e00-\u9fa5a-zA-Z]/.test(tok) && /\d+(?:\.\d{1,2})?/.test(tok) && !/^\d+[-–]\d+/.test(tok))) {
      chunks = spaceTokens;
    }
  }

  if (chunks.length >= 2) {
    const parsedItems = [];
    let allValid = true;
    for (const ch of chunks) {
      const p = parseQuickInput(ch);
      if (!p || p.kind !== 'expense' || p.ambiguousDecimal || !p.amountCents || p.amountCents <= 0) {
        allValid = false;
        break;
      }
      parsedItems.push(p);
    }
    if (allValid && parsedItems.length >= 2) {
      return {
        mode: 'batch',
        items: parsedItems,
        totalCents: parsedItems.reduce((s, it) => s + it.amountCents, 0)
      };
    }
  }

  return { mode: 'single', item: parseQuickInput(raw) };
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

function selectDraftFeeling(feelingId) {
  const norm = normalizeFeeling(feelingId);
  const currentEffective = draftFeelingOverride || parseQuickInput(document.getElementById('quickInput')?.value || '')?.feeling || 'neutral';
  // Tap active pill again to deselect back to plain ordinary record ('neutral')
  draftFeelingOverride = currentEffective === norm ? 'neutral' : norm;
  previewQuickParse();
}

function renderFeelingPills(activeFeeling) {
  const strip = document.getElementById('feelingStrip');
  if (!strip) return;
  strip.querySelectorAll('.feeling-pill[data-feeling]').forEach(btn => {
    const fid = btn.getAttribute('data-feeling');
    btn.classList.remove('active-essential', 'active-happy', 'active-try');
    if (fid === activeFeeling) {
      btn.classList.add(`active-${fid}`);
    }
  });
}

function previewQuickParse() {
  const val = document.getElementById('quickInput')?.value || '';
  const box = document.getElementById('quickPreview');
  const tagsBox = document.getElementById('quickPreviewTags');
  const feelStrip = document.getElementById('feelingStrip');
  if (!box || !tagsBox) return;

  const res = parseQuickInputBatch(val);
  clearChildren(tagsBox);

  if (!res) {
    box.classList.add('hidden');
    return;
  }

  if (res.mode === 'batch') {
    box.classList.remove('hidden');
    if (feelStrip) feelStrip.classList.remove('hidden');
    renderFeelingPills(draftFeelingOverride || 'neutral');
    tagsBox.appendChild(
      el('span', { style: 'padding:2px 8px; border-radius:999px; background-color:var(--accent-sage-soft); color:var(--accent-sage); font-weight:600;' }, `连记 ${res.items.length} 笔 · 共 ${formatMoney(res.totalCents)}`)
    );
    res.items.forEach(it => {
      tagsBox.appendChild(
        el('span', { className: 'text-2xs text-sub', style: 'padding:2px 7px; border-radius:999px; background-color:var(--bg-subtle);' }, `${it.merchant} ${formatMoney(it.amountCents, { trimZeroCents: true })}`)
      );
    });
    return;
  }

  const p = res.item;
  if (!p || (!p.amountCents && !p.ambiguousDecimal)) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  if (p.ambiguousDecimal) {
    if (feelStrip) feelStrip.classList.add('hidden');
    tagsBox.appendChild(el('span', { style: 'color:var(--accent-warm); font-weight:500;' }, `金额「${p.rawToken}」超过两位小数，请修改为准确分值`));
    return;
  }

  if (p.kind === 'transfer') {
    if (feelStrip) feelStrip.classList.add('hidden');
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

  if (feelStrip) feelStrip.classList.remove('hidden');
  renderFeelingPills(p.feeling);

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
    style: 'padding:3px 9px; border-radius:999px; background-color:var(--bg-subtle); color:var(--text-sub); border:1px solid var(--border-hairline);',
    onClick: cycleDraftAccount
  }, getAccLabel(p.account)));
  tagsBox.appendChild(el('button', {
    type: 'button',
    title: '点击切换分类',
    style: 'padding:3px 9px; border-radius:999px; background-color:var(--bg-subtle); color:var(--text-sub); border:1px solid var(--border-hairline);',
    onClick: cycleDraftCategory
  }, p.category));
}

function handleQuickSubmit() {
  const input = document.getElementById('quickInput');
  if (!input) return;
  const res = parseQuickInputBatch(input.value);
  if (!res) { showToast('需要包含金额哦，比如“2杯拿铁 39元”或“地铁6 午饭28”'); return; }

  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const dateStr = `${getTodayISO()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const createdStamp = getNowLocalISO();

  if (res.mode === 'batch') {
    const createdIds = [];
    const records = res.items.map((it, idx) => {
      const id = `t_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
      createdIds.push(id);
      return {
        id,
        kind: 'expense',
        source: 'manual',
        date: dateStr,
        createdAtAfterReconcile: createdStamp,
        merchant: it.merchant,
        amount: centsToYuan(it.amountCents),
        amountCents: it.amountCents,
        category: it.category,
        accountId: it.account.id,
        feeling: draftFeelingOverride ? normalizeFeeling(draftFeelingOverride) : it.feeling,
        reflection: null
      };
    });

    const ok = commitMutation(s => {
      for (let i = records.length - 1; i >= 0; i--) s.transactions.unshift(records[i]);
    });
    if (!ok) return;

    input.value = '';
    draftFeelingOverride = null;
    draftAccountOverrideId = null;
    draftCategoryOverride = null;
    draftAmountOverrideCents = null;
    document.getElementById('quickPreview').classList.add('hidden');
    if (typeof closeQuickEntrySheet === 'function') closeQuickEntrySheet();

    renderAll();
    triggerGhostMotion();
    showGhostBubble(`一口气记好了 ${records.length} 笔`);
    showToast(
      `已连记 ${records.length} 笔 · 共 ${formatMoney(res.totalCents)}`,
      '全部撤销',
      () => undoTransactionsByIds(createdIds)
    );
    return;
  }

  const p = res.item;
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
  if (typeof closeQuickEntrySheet === 'function') closeQuickEntrySheet();

  renderAll();
  triggerGhostMotion();
  if (p.kind === 'transfer') {
    showGhostBubble('内部转账已更新两边余额');
  } else if (p.feeling === 'try') {
    showGhostBubble('记好啦，7 天后再来问你值不值');
  } else {
    showGhostBubble(`已记入 ${getAccLabel(p.account)}`);
  }
  showToast(
    `已记好：${newRecord.merchant} ${formatMoney(newRecord.amountCents)}`,
    '撤销',
    () => undoTransactionsByIds([newId])
  );
}

function undoTransactionById(txId) {
  undoTransactionsByIds([txId]);
}

function undoTransactionsByIds(txIds) {
  const idSet = new Set(txIds || []);
  if (idSet.size === 0) return;
  if (commitMutation(s => { s.transactions = s.transactions.filter(t => !idSet.has(t.id)); })) {
    renderAll();
    showToast(idSet.size > 1 ? `已撤销刚才连记的 ${idSet.size} 笔记录 ✓` : '已撤销刚才那笔记录 ✓');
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

  // Smart UX: if the user drops/picks a GhostLedger .json backup inside 账单箱, seamlessly open backup restore!
  for (const f of files) {
    if (f.size > MAX_IMPORT_FILE_BYTES) continue;
    const isJsonName = /\.json$/i.test(f.name || '');
    if (isJsonName || f.size <= 5 * 1024 * 1024) {
      try {
        const peekBuf = await f.slice(0, 64).arrayBuffer();
        const head = new TextDecoder('utf-8').decode(peekBuf).replace(/^\uFEFF/, '').trimStart();
        if (isJsonName || head.startsWith('{')) {
          const rawText = new TextDecoder('utf-8').decode(await f.arrayBuffer());
          const cleaned = rawText.replace(/^\uFEFF/, '').trim();
          const probe = JSON.parse(cleaned);
          const isGhostBackup = Boolean(
            probe && typeof probe === 'object' && !Array.isArray(probe) &&
            (probe.ghostLedgerEncryptedBackup || (Array.isArray(probe.accounts) && Array.isArray(probe.transactions)))
          );
          if (isGhostBackup || isJsonName) {
            await processBackupRawText(f.name, rawText);
            return;
          }
        }
      } catch (_e) {
        if (isJsonName) {
          showToast('该 .json 文件不是有效的幽灵记备份（请确认文件未损坏）');
          return;
        }
      }
    }
  }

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
  const addedUncItems = stagingResult.uncertain.filter(u => u.resolved && u.resolved !== 'self' && u.resolved !== 'merge');
  const allToAdd = [...stagingResult.normals, ...addedUncItems];
  const totalToAdd = allToAdd.length;
  const totalAddCents = allToAdd.reduce((s, it) => s + (it.amountCents || toCents(it.amount, 0)), 0);
  const totalDedup = stagingResult.highlights.length + skippedUncCount;

  // 1. TOP PRIORITY HERO: Plain-language count + total + date coverage + category breakdown chips
  const headerTitle = document.getElementById('stagingHeaderTitle');
  if (headerTitle) {
    headerTitle.textContent = totalToAdd > 0
      ? `本次将新增 ${totalToAdd} 笔 · 共 ${formatMoney(totalAddCents)}`
      : (pendingUnc.length > 0 ? `有 ${pendingUnc.length} 笔待确认，其余已自动去重` : '这批账单已全部记录过（无新增消费）');
  }

  const covText = document.getElementById('stagingCoverageText');
  if (covText) {
    const allDates = [...allToAdd, ...stagingResult.highlights, ...stagingResult.uncertain]
      .map(x => (x.date || '').slice(0, 10)).filter(Boolean).sort();
    const rangeStr = allDates.length >= 2
      ? `覆盖 ${allDates[0]} 至 ${allDates[allDates.length - 1]}`
      : (allDates.length === 1 ? `日期 ${allDates[0]}` : '');
    const hintParts = [];
    if (rangeStr) hintParts.push(rangeStr);
    if (totalDedup > 0) hintParts.push(`已挡掉 ${totalDedup} 笔重复/非消费`);
    if (pendingUnc.length > 0) hintParts.push(`${pendingUnc.length} 笔待点确认`);
    covText.textContent = hintParts.join(' · ') || '核对下方明细无误后确认入账';
  }

  // Category summary chips for everything being added
  const catSummaryBox = document.getElementById('stagingCategorySummary');
  if (catSummaryBox) {
    clearChildren(catSummaryBox);
    const catMap = new Map();
    allToAdd.forEach(it => {
      const cat = normalizeCategory(it.category || classifyMerchant(`${it.merchant || ''} ${it.summary || ''}`, it.merchant || ''));
      const cur = catMap.get(cat) || { count: 0, cents: 0 };
      cur.count++;
      cur.cents += (it.amountCents || toCents(it.amount, 0));
      catMap.set(cat, cur);
    });
    const sortedCats = Array.from(catMap.entries()).sort((a, b) => b[1].cents - a[1].cents);
    sortedCats.forEach(([cat, info]) => {
      catSummaryBox.appendChild(
        el('span', { className: 'cat-summary-chip tabular-nums' },
          el('span', null, cat),
          el('span', { className: 'text-muted' }, `${info.count}笔`),
          el('span', { style: 'color:var(--accent-sage); font-weight:600;' }, formatMoney(info.cents, { trimZeroCents: true }))
        )
      );
    });
  }

  const commitBtn = document.getElementById('commitStagingBtn');
  if (commitBtn) {
    if (isDrill) {
      commitBtn.textContent = '结束演练预览';
    } else if (pendingUnc.length > 0) {
      commitBtn.textContent = totalToAdd > 0 ? `先记 ${totalToAdd} 笔（${pendingUnc.length} 笔留箱）` : `保留 ${pendingUnc.length} 笔待核对`;
    } else {
      commitBtn.textContent = totalToAdd > 0 ? `确认入账 ${totalToAdd} 笔` : '完成关闭';
    }
  }

  // Per-file breakdown list (compact)
  const fileBox = document.getElementById('stagingFileSummaryList');
  if (fileBox) {
    clearChildren(fileBox);
    const reports = stagingResult.fileReports || [];
    if (reports.length > 0) {
      fileBox.classList.remove('hidden');
      reports.forEach(rep => {
        const badgeColor = rep.status === 'ok' ? 'var(--accent-sage)' : 'var(--accent-warm)';
        fileBox.appendChild(
          el('div', { className: 'row-between text-2xs', style: 'padding:5px 9px; border-radius:10px; background-color:var(--bg-subtle);' },
            el('span', { className: 'font-medium truncate', style: 'max-width:52%;' }, rep.name),
            el('span', { style: `color:${badgeColor}; text-align:right;` }, rep.detail || `${rep.count || 0} 行`)
          )
        );
      });
    } else {
      fileBox.classList.add('hidden');
    }
  }

  // Visible list of new expenses right under the hero summary!
  const normWrap = document.getElementById('stagingNormalsWrap');
  const normSummary = document.getElementById('stagingNormalsSummary');
  const normContainer = document.getElementById('stagingNormalList');
  if (normWrap && normContainer) {
    clearChildren(normContainer);
    if (allToAdd.length === 0) {
      normWrap.classList.add('hidden');
    } else {
      normWrap.classList.remove('hidden');
      if (normSummary) normSummary.textContent = `即将入账的新增消费（共 ${allToAdd.length} 笔）`;
      const normLimit = stagingShowAllNormals ? allToAdd.length : 15;
      allToAdd.slice(0, normLimit).forEach(n => {
        const cat = normalizeCategory(n.category || classifyMerchant(`${n.merchant || ''} ${n.summary || ''}`, n.merchant || ''));
        const refundBadge = n.refundedCents ? `（原 ${formatMoney(n.originalAmountCents)} 退 ${formatMoney(n.refundedCents)}）` : '';
        normContainer.appendChild(
          el('div', { className: 'card card-sm row-between text-xs', style: 'padding:9px 12px;' },
            el('div', { style: 'min-width:0;' },
              el('div', { className: 'font-medium truncate' }, `${n.merchant}${refundBadge}`),
              el('div', { className: 'row-center text-2xs text-muted', style: 'gap:6px; margin-top:2px;' },
                el('span', null, (n.date || '').slice(0, 10)),
                el('span', { style: 'padding:1px 6px; border-radius:6px; background-color:var(--bg-subtle); color:var(--text-sub);' }, cat)
              )
            ),
            el('span', { className: 'font-semibold tabular-nums', style: 'flex-shrink:0;' }, formatMoney(n.amountCents || toCents(n.amount, 0)))
          )
        );
      });
      if (allToAdd.length > 15) {
        normContainer.appendChild(
          el('button', {
            type: 'button',
            className: 'text-2xs text-sub',
            style: 'padding:6px; text-decoration:underline dotted;',
            onClick: () => { stagingShowAllNormals = !stagingShowAllNormals; renderImportStaging(); }
          }, stagingShowAllNormals ? '收起新增消费列表' : `展开查看全部 ${allToAdd.length} 笔新增消费`)
        );
      }
    }
  }

  // 2. MIDDLE: Uncertain confirmation cards (completely hidden if 0)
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
        actionRow = el('div', { className: 'row-wrap', style: 'gap:6px;' },
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:6px 11px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'self', false) }, '算自己互转'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'self', true) }, '是我的卡并记住'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'expense', false) }, '付给他人')
        );
      } else if (u.type === 'essential_merchant') {
        actionRow = el('div', { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn-sage btn-tactile', style: 'padding:6px 12px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'essential', false) }, '仅本次算刚需'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'essential', true) }, '永久记为刚需'),
          el('button', { type: 'button', className: 'btn-ghost', style: 'padding:6px 10px;', onClick: () => resolveUncertain(u.id, 'normal', false) }, '算普通消费')
        );
      } else {
        actionRow = el('div', { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:6px 12px; font-size:12px;', onClick: () => resolveUncertain(u.id, 'merge', false) }, '同一笔（合并，保留手记标签）'),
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

  // 3. BOTTOM (Collapsed): Filtered Duplicates / Refunds / Internal Transfers (still 100% auditable & restorable!)
  const dedupDetails = document.getElementById('stagingDedupDetails');
  const dedupSummary = document.getElementById('stagingDedupSummary');
  const hiContainer = document.getElementById('stagingHighlightList');
  if (dedupDetails && hiContainer) {
    clearChildren(hiContainer);
    if (stagingResult.highlights.length === 0) {
      dedupDetails.classList.add('hidden');
    } else {
      dedupDetails.classList.remove('hidden');
      if (dedupSummary) {
        dedupSummary.textContent = `已帮你挡掉 ${stagingResult.highlights.length} 笔重复 / 退款 / 内部互转（展开核查或恢复）`;
      }
      const hiLimit = stagingShowAllHighlights ? stagingResult.highlights.length : 12;
      stagingResult.highlights.slice(0, hiLimit).forEach(h => {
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
    }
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

    // 2) Enrich existing cross-channel matched records (including blind needsClaim auto-captures!)
    const genericBlindRe = /快捷支付|财付通|支付宝消费|微信支付|银行卡消费|消费$|转账支出$/;
    stagingResult.highlights.forEach(h => {
      if (h.matchedTxId) {
        const ex = s.transactions.find(t => t.id === h.matchedTxId);
        if (ex) {
          if (h.enrichMerchant && (ex.needsClaim || genericBlindRe.test(ex.merchant || ''))) {
            ex.merchant = h.enrichMerchant;
            ex.category = classifyMerchant(h.enrichMerchant, h.enrichMerchant);
            ex.needsClaim = false;
          }
          ex.evidenceCount = (ex.evidenceCount || 1) + 1;
        }
      }
    });

    // 3) Insert normal records — or upgrade a matching same-day blind needsClaim auto-capture in-place!
    const enrichedIds = new Set();
    stagingResult.normals.forEach((n, idx) => {
      const acc = resolveOrAutoCreateAccount(n.payMethod, n.fileChannel, s.accounts, s.learnedRules.selfCardLast4s, s.defaultAccountId);
      const cents = typeof n.amountCents === 'number' ? n.amountCents : toCents(n.amount, 0);
      const nDay = (n.date || '').slice(0, 10);
      const blindMatch = nDay ? s.transactions.find(t =>
        t.kind === 'expense' &&
        t.source === 'auto' &&
        (t.needsClaim || genericBlindRe.test(t.merchant || '')) &&
        !enrichedIds.has(t.id) &&
        txCents(t) === cents &&
        (t.date || '').slice(0, 10) === nDay
      ) : null;
      if (blindMatch && n.merchant && !genericBlindRe.test(n.merchant)) {
        blindMatch.merchant = n.merchant;
        blindMatch.category = normalizeCategory(n.category || classifyMerchant(n.merchant, n.merchant));
        blindMatch.needsClaim = false;
        blindMatch.sourceFile = n.sourceFile || blindMatch.sourceFile;
        blindMatch.sourceTxId = n.sourceTxId || blindMatch.sourceTxId;
        enrichedIds.add(blindMatch.id);
        return;
      }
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

  (state.learnedRules.claimPatterns || []).forEach(p => chips.push({
    label: `${formatMoney(p.amountCents, { trimZeroCents: true })} → ${p.merchant}${p.autoApply ? '（自动认领）' : ''}`,
    remove: () => commitMutation(s => { s.learnedRules.claimPatterns = (s.learnedRules.claimPatterns || []).filter(x => x.id !== p.id); })
  }));

  document.getElementById('memoryCountBadge').textContent = `${chips.length} 条`;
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

function triggerDownloadJSON(fileName, jsonText) {
  if (typeof window !== 'undefined' && window.GhostAndroid && typeof window.GhostAndroid.saveBackupFile === 'function') {
    window.GhostAndroid.saveBackupFile(fileName, jsonText);
    return;
  }
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function exportBackupJSON() {
  const payload = structuredClone(state);
  payload.exportedAt = getNowLocalISO();
  payload.schemaVersion = SCHEMA_VERSION;
  triggerDownloadJSON(`ghost-ledger-backup-${getTodayISO()}.json`, JSON.stringify(payload, null, 2));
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
  triggerDownloadJSON(`ghost-ledger-encrypted-${getTodayISO()}.json`, JSON.stringify(wrapper, null, 2));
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

async function processBackupRawText(fileName, rawText) {
  try {
    const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      showToast('备份文件为空（原账本未改动）');
      return;
    }
    let parsed = JSON.parse(cleaned);
    if (parsed && parsed.ghostLedgerEncryptedBackup) {
      const pw = await promptFilePassword(fileName || '加密备份', 'backup', false);
      if (!pw) { showToast('已取消恢复加密备份'); return; }
      const key = await deriveBackupCryptoKey(pw, base64ToBytes(parsed.salt));
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(parsed.iv) }, key, base64ToBytes(parsed.cipher));
      parsed = JSON.parse(new TextDecoder('utf-8').decode(plainBuf));
    }

    // Backfill optional fields from older/partial backups before strict account/tx validation
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
      if (typeof parsed.baselineIncome !== 'number' && typeof parsed.baselineIncomeCents !== 'number') parsed.baselineIncome = 0;
      if (typeof parsed.payday !== 'number' || !Number.isFinite(parsed.payday)) parsed.payday = 15;
      if (!parsed.learnedRules || typeof parsed.learnedRules !== 'object') parsed.learnedRules = {};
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
    showToast(`解析备份文件失败：${err?.message ? String(err.message).slice(0, 40) : '格式无效'}（原账本完好未变）`);
  }
}

window.__ghostOnAndroidBackupRead = function (fileName, base64Text, errMsg) {
  if (errMsg) {
    showToast(`读取备份文件失败：${errMsg}`);
    return;
  }
  try {
    const bytes = base64ToBytes(base64Text);
    const decoded = new TextDecoder('utf-8').decode(bytes);
    processBackupRawText(fileName, decoded);
  } catch (err) {
    showToast('解码备份文件失败（请确认选择的是幽灵记导出的 .json 文件）');
  }
};

function importBackupJSON(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    processBackupRawText(file.name, String(reader.result || ''));
  };
  reader.onerror = () => {
    showToast('读取所选备份文件失败，请重试');
  };
  reader.readAsText(file);
  if (e.target) e.target.value = '';
}

// ==================== MODALS (PLAN, TRANSFER, PAY BILL, RECONCILE, EDIT ACCOUNT, EDIT TX) ====================
function openPlanModal() {
  let pickedMode = state.cycleMode || 'month';
  const capInp = el('input', { id: 'mCap', type: 'number', min: '0', step: '1', placeholder: '0 或留空表示不设上限', value: state.spendingCap > 0 ? String(state.spendingCap) : '', className: 'input-box font-semibold tabular-nums', style: 'color:var(--accent-sage);' });
  const payInp = el('input', { id: 'mPay', type: 'number', min: '1', max: '31', value: String(state.payday || 15), className: 'input-box font-semibold tabular-nums' });
  const billInp = el('input', { id: 'mBill', type: 'number', min: '1', max: '31', value: String(state.billingDay || 1), className: 'input-box font-semibold tabular-nums' });

  const modeBtnsWrap = el('div', { className: 'row-wrap', style: 'gap:6px;' });
  const modes = [
    { id: 'month', label: '本月（1号起）' },
    { id: 'payday', label: '发薪日起' },
    { id: 'billing', label: '信用卡账单日起' }
  ];
  const renderModeBtns = () => {
    clearChildren(modeBtnsWrap);
    modes.forEach(m => {
      const on = pickedMode === m.id;
      modeBtnsWrap.appendChild(el('button', {
        type: 'button',
        className: 'pill-btn btn-tactile',
        style: {
          backgroundColor: on ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)',
          borderColor: on ? 'var(--accent-lavender)' : 'var(--border-hairline)',
          color: on ? 'var(--accent-lavender)' : 'var(--text-sub)'
        },
        onClick: () => { pickedMode = m.id; renderModeBtns(); }
      }, m.label));
    });
  };
  renderModeBtns();

  openModalWithNodes([
    el('div', { className: 'row-between' },
      el('span', { className: 'text-sm font-semibold' }, '记账周期 & 可选花销上限'),
      el('button', { type: 'button', className: 'text-xs text-muted', onClick: closeModal }, '✕')
    ),
    el('div', { className: 'stack-sm text-xs' },
      el('label', { className: 'text-sub' }, '首页统计周期'),
      modeBtnsWrap,
      el('label', { style: 'color:var(--accent-sage); margin-top:4px;' }, '本期花销上限（元，可选，填 0 不设）'),
      capInp,
      el('div', { className: 'grid-2-fixed' },
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '每月发薪日(号)'), payInp),
        el('div', { className: 'stack-sm', style: 'gap:4px;' }, el('label', { className: 'text-sub' }, '信用卡账单日(号)'), billInp)
      )
    ),
    el('div', { className: 'row-center', style: 'justify-content:flex-end;' },
      el('button', { type: 'button', className: 'btn-ghost', onClick: closeModal }, '取消'),
      el('button', {
        type: 'button',
        className: 'btn-primary btn-tactile',
        onClick: () => {
          const capRaw = capInp.value.trim() || '0';
          const cc = parseDecimalToCentsStrict(capRaw, false);
          const p = parseInt(payInp.value, 10);
          const b = parseInt(billInp.value, 10);
          if (cc.cents === null || cc.cents < 0) { showToast('请输入有效上限金额'); return; }
          if (commitMutation(s => {
            s.cycleMode = pickedMode;
            s.spendingCapCents = cc.cents;
            s.spendingCap = centsToYuan(cc.cents);
            s.budgetConfigured = cc.cents > 0;
            if (p >= 1 && p <= 31) s.payday = p;
            if (b >= 1 && b <= 31) s.billingDay = b;
          })) {
            renderAll();
            closeModal();
            showToast('周期与花销上限已更新 ✓');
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
                target.needsClaim = false;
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

// ==================== BUILT-IN ZERO-CDN WATERCOLOR PASTEL SVG ICON SYSTEM (v9.4.1) ====================
const CAT_VISUAL_STYLES = {
  '餐饮美食': { bg: 'var(--cat-food-bg)',    fg: 'var(--cat-food-fg)',    icon: 'food' },
  '咖啡茶饮': { bg: 'var(--cat-drink-bg)',   fg: 'var(--cat-drink-fg)',   icon: 'coffee' },
  '交通出行': { bg: 'var(--cat-transit-bg)', fg: 'var(--cat-transit-fg)', icon: 'transit' },
  '超市便利': { bg: 'var(--cat-market-bg)',  fg: 'var(--cat-market-fg)',  icon: 'basket' },
  '网购服饰': { bg: 'var(--cat-shop-bg)',    fg: 'var(--cat-shop-fg)',    icon: 'bag' },
  '休闲娱乐': { bg: 'var(--cat-transit-bg)', fg: 'var(--cat-transit-fg)', icon: 'sparkle' },
  '社交人情': { bg: 'var(--cat-rose-bg)',    fg: 'var(--cat-rose-fg)',    icon: 'heart' },
  '医疗健康': { bg: 'var(--cat-food-bg)',    fg: 'var(--cat-food-fg)',    icon: 'health' },
  '居家通讯': { bg: 'var(--cat-home-bg)',    fg: 'var(--cat-home-fg)',    icon: 'home' },
  '借贷分期': { bg: 'var(--cat-shop-bg)',    fg: 'var(--cat-shop-fg)',    icon: 'card' },
  '其他':     { bg: 'var(--cat-home-bg)',    fg: 'var(--cat-home-fg)',    icon: 'tag' },
  'transfer': { bg: 'var(--cat-transit-bg)', fg: 'var(--cat-transit-fg)', icon: 'transfer' }
};

function createThinSvgIcon(iconName, size = 22) {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    width: String(size),
    height: String(size),
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.65',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  });
  switch (iconName) {
    case 'food':
      // Delicate 3-prong fork + rounded oval spoon (matching concept)
      svg.append(
        svgEl('path', { d: 'M6 4v4.4a2.3 2.3 0 0 0 4.6 0V4' }),
        svgEl('line', { x1: '8.3', y1: '4', x2: '8.3', y2: '20' }),
        svgEl('ellipse', { cx: '16', cy: '7.4', rx: '2.5', ry: '3.5' }),
        svgEl('line', { x1: '16', y1: '10.9', x2: '16', y2: '20' })
      );
      break;
    case 'coffee':
      // Cute steaming ceramic mug with twin curls (matching concept)
      svg.append(
        svgEl('path', { d: 'M5.2 11.2h10.4v4.3a4.2 4.2 0 0 1-4.2 4.2H9.4a4.2 4.2 0 0 1-4.2-4.2v-4.3z' }),
        svgEl('path', { d: 'M15.6 12.4h1.8a2.1 2.1 0 0 1 0 4.2h-1.8' }),
        svgEl('path', { d: 'M8.8 8.6c-.45-.9.45-1.7 0-2.6' }),
        svgEl('path', { d: 'M12.2 8.6c-.45-.9.45-1.7 0-2.6' })
      );
      break;
    case 'transit':
      // Cute rounded front-view metro train with windshield, headlights & rail feet
      svg.append(
        svgEl('rect', { x: '6', y: '4', width: '12', height: '13.5', rx: '3.4' }),
        svgEl('line', { x1: '9.5', y1: '6.4', x2: '14.5', y2: '6.4' }),
        svgEl('rect', { x: '8.1', y: '8.3', width: '7.8', height: '4.1', rx: '1' }),
        svgEl('circle', { cx: '9.2', cy: '14.9', r: '0.85', fill: 'currentColor', stroke: 'none' }),
        svgEl('circle', { cx: '14.8', cy: '14.9', r: '0.85', fill: 'currentColor', stroke: 'none' }),
        svgEl('line', { x1: '8.4', y1: '17.5', x2: '7.1', y2: '20' }),
        svgEl('line', { x1: '15.6', y1: '17.5', x2: '16.9', y2: '20' })
      );
      break;
    case 'basket':
      svg.append(
        svgEl('path', { d: 'M4.5 10.2h15l-1.4 8.5a2 2 0 0 1-2 1.6H7.9a2 2 0 0 1-2-1.6l-1.4-8.5z' }),
        svgEl('path', { d: 'M8.5 10.2l2.6-5.2' }),
        svgEl('path', { d: 'M15.5 10.2l-2.6-5.2' }),
        svgEl('line', { x1: '10', y1: '14', x2: '10', y2: '17' }),
        svgEl('line', { x1: '14', y1: '14', x2: '14', y2: '17' })
      );
      break;
    case 'bag':
      // Classic rounded tote shopping bag with arched handle (matching concept)
      svg.append(
        svgEl('path', { d: 'M6.5 9.2h11l1 9.2a2 2 0 0 1-2 2.2H7.5a2 2 0 0 1-2-2.2l1-9.2z' }),
        svgEl('path', { d: 'M9 9.2V7.4a3 3 0 0 1 6 0v1.8' })
      );
      break;
    case 'sparkle':
      svg.append(
        svgEl('path', { d: 'M12 3.5l2 5.5 5.5 2-5.5 2-2 5.5-2-5.5-5.5-2 5.5-2z' })
      );
      break;
    case 'heart':
      svg.append(
        svgEl('path', { d: 'M12 19.6s-6.8-4.4-6.8-9.6a3.9 3.9 0 0 1 6.8-2.6A3.9 3.9 0 0 1 18.8 10c0 5.2-6.8 9.6-6.8 9.6z' })
      );
      break;
    case 'health':
      svg.append(
        svgEl('rect', { x: '4.5', y: '4.5', width: '15', height: '15', rx: '4' }),
        svgEl('line', { x1: '12', y1: '8.5', x2: '12', y2: '15.5' }),
        svgEl('line', { x1: '8.5', y1: '12', x2: '15.5', y2: '12' })
      );
      break;
    case 'home':
      svg.append(
        svgEl('path', { d: 'M4.5 10.8L12 4.5l7.5 6.3' }),
        svgEl('path', { d: 'M6.5 9.8V18.8a1.2 1.2 0 0 0 1.2 1.2h8.6a1.2 1.2 0 0 0 1.2-1.2V9.8' })
      );
      break;
    case 'card':
      svg.append(
        svgEl('rect', { x: '3.5', y: '6.2', width: '17', height: '11.6', rx: '2.6' }),
        svgEl('line', { x1: '3.5', y1: '10.2', x2: '20.5', y2: '10.2' })
      );
      break;
    case 'transfer':
      svg.append(
        svgEl('polyline', { points: '17 3.5 20.5 7 17 10.5' }),
        svgEl('path', { d: 'M4 11V9.5A2.5 2.5 0 0 1 6.5 7h14' }),
        svgEl('polyline', { points: '7 20.5 3.5 17 7 13.5' }),
        svgEl('path', { d: 'M20 13v1.5a2.5 2.5 0 0 1-2.5 2.5h-14' })
      );
      break;
    case 'moon':
      svg.append(svgEl('path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }));
      break;
    case 'sun':
      svg.append(
        svgEl('circle', { cx: '12', cy: '12', r: '4.5' }),
        svgEl('line', { x1: '12', y1: '2', x2: '12', y2: '4.5' }),
        svgEl('line', { x1: '12', y1: '19.5', x2: '12', y2: '22' }),
        svgEl('line', { x1: '4.2', y1: '4.2', x2: '6', y2: '6' }),
        svgEl('line', { x1: '18', y1: '18', x2: '19.8', y2: '19.8' }),
        svgEl('line', { x1: '2', y1: '12', x2: '4.5', y2: '12' }),
        svgEl('line', { x1: '19.5', y1: '12', x2: '22', y2: '12' }),
        svgEl('line', { x1: '4.2', y1: '19.8', x2: '6', y2: '18' }),
        svgEl('line', { x1: '18', y1: '6', x2: '19.8', y2: '4.2' })
      );
      break;
    default:
      svg.append(
        svgEl('path', { d: 'M4.5 11V5.5a1 1 0 0 1 1-1H11l8.2 8.2-6.5 6.5L4.5 11z' }),
        svgEl('circle', { cx: '8.6', cy: '8.6', r: '1.1', fill: 'currentColor', stroke: 'none' })
      );
      break;
  }
  return svg;
}

function createCategoryIconCircle(catOrKind, iconSize = 22) {
  const key = catOrKind === 'transfer' ? 'transfer' : normalizeCategory(catOrKind);
  const spec = CAT_VISUAL_STYLES[key] || CAT_VISUAL_STYLES['其他'];
  return el('span', {
    className: 'cat-icon-circle',
    style: `background-color:${spec.bg}; color:${spec.fg};`
  }, createThinSvgIcon(spec.icon, iconSize));
}

function formatDayGroupLabel(isoDate) {
  const today = getTodayISO();
  if (isoDate === today) return '今天';
  if (isoDate === shiftDaysISO(-1)) return '昨天';
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate || '更早';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
  return `${Number(m[2])}月${Number(m[3])}日 ${wk}`;
}

function renderHeroMoney(targetEl, cents) {
  if (!targetEl) return;
  const full = formatMoney(cents); // e.g. "¥686.00" or "-¥12.50"
  const m = full.match(/^(-?¥)([^.]+)(\.\d{2})$/);
  clearChildren(targetEl);
  if (!m) {
    targetEl.textContent = full;
    return;
  }
  targetEl.append(
    el('span', { className: 'hero-num-yen' }, m[1]),
    el('span', null, m[2]),
    el('span', { className: 'hero-num-dec' }, m[3])
  );
}

function openQuickEntrySheet() {
  const sheet = document.getElementById('floatingInputBar');
  if (!sheet) return;
  document.getElementById('toast')?.classList.remove('show', 'interactive');
  sheet.classList.remove('hidden');
  setTimeout(() => document.getElementById('quickInput')?.focus(), 60);
}

function closeQuickEntrySheet() {
  const sheet = document.getElementById('floatingInputBar');
  if (!sheet) return;
  sheet.classList.add('hidden');
}

// ==================== RENDER ALL ====================
function renderAll() {
  normalizeStateInPlace(state);
  updateDemoBanner();

  const bgColor = state.theme === 'light' ? '#EFEBF5' : '#15141B';
  document.documentElement.style.backgroundColor = bgColor;
  document.body.style.backgroundColor = bgColor;
  document.getElementById('app').setAttribute('data-theme', state.theme);
  const themeIconEl = document.getElementById('themeIcon');
  if (themeIconEl) {
    clearChildren(themeIconEl);
    themeIconEl.appendChild(createThinSvgIcon(state.theme === 'light' ? 'moon' : 'sun', 18));
  }
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', bgColor);
  try { window.GhostAndroid?.setStatusBarTheme?.(state.theme === 'dark'); } catch (e) {}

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
  closeQuickEntrySheet();
  document.getElementById('openQuickEntryFab')?.classList.toggle('hidden', tab !== 'home' && tab !== 'ledger');
  renderNav();
  if (tab === 'report') renderReports();
  if (tab === 'settings') renderSettings();
  if (tab === 'bills') renderImportStaging();
}

function renderNav() {
  document.querySelectorAll('.nav-pill[data-tab]').forEach(btn => {
    const on = btn.getAttribute('data-tab') === currentTab;
    btn.classList.toggle('active', on);
  });
  document.getElementById('settingsNavBtn')?.classList.toggle('active', currentTab === 'settings');
  const hasPending = Boolean(stagingResult && stagingResult.uncertain && stagingResult.uncertain.some(u => !u.resolved));
  document.getElementById('navSyncDot')?.classList.toggle('hidden', !hasPending);
}

let returnGreetingShown = false;

function buildTxRowNode(t, { compactDate = false } = {}) {
  const cents = txCents(t);
  const timePart = (t.date || '').length > 10 ? (t.date || '').slice(11, 16) : (t.date || '').slice(5, 10);
  const stampPart = compactDate ? timePart : (t.date || '').slice(5);

  if (t.kind === 'transfer') {
    const fr = state.accounts.find(a => a.id === t.fromAccountId);
    const to = state.accounts.find(a => a.id === t.toAccountId);
    const shortRoute = `${fr ? fr.name : '转出'} → ${to ? to.name : '转入'}`;
    return el('div', { className: 'ledger-row', style: 'cursor:pointer;', onClick: () => openEditTxModal(t.id) },
      createCategoryIconCircle('transfer', 22),
      el('div', { style: 'min-width:0; flex:1;' },
        el('div', { className: 'tx-title truncate' }, shortRoute),
        el('div', { className: 'tx-sub truncate' }, `${stampPart} · 内部互转，不计消费`)
      ),
      el('span', { className: 'tx-amount transfer tabular-nums' }, formatMoney(cents))
    );
  }

  const acc = state.accounts.find(a => a.id === t.accountId);
  const normFeel = normalizeFeeling(t.feeling);
  const f = FEELINGS.find(x => x.id === normFeel) || FEELINGS[0];
  const refundTag = t.refundedCents ? `（已退 ${formatMoney(t.refundedCents)}）` : '';
  const subParts = [stampPart, acc ? getAccLabel(acc) : '默认'];
  if (normFeel !== 'neutral') subParts.push(f.label);
  else subParts.push(normalizeCategory(t.category));

  const subChildren = [el('span', { className: 'truncate' }, subParts.filter(Boolean).join(' · '))];
  if (t.needsClaim) {
    subChildren.push(
      el('span', {
        style: 'padding:1px 6px; border-radius:999px; background-color:var(--accent-amber-soft); color:var(--accent-amber); font-weight:600; font-size:10px; flex-shrink:0;'
      }, '待认领')
    );
  }

  return el('div', { className: 'ledger-row', style: 'cursor:pointer;', onClick: () => openEditTxModal(t.id) },
    createCategoryIconCircle(t.category, 22),
    el('div', { style: 'min-width:0; flex:1;' },
      el('div', { className: 'tx-title truncate' }, `${t.merchant}${refundTag}`),
      el('div', { className: 'row-center tx-sub', style: 'gap:6px;' }, ...subChildren)
    ),
    el('span', { className: 'tx-amount tabular-nums' }, `-${formatMoney(cents)}`)
  );
}

function renderHome() {
  const m = getMetrics();
  const { skin, badge } = resolveActiveGhostSkin();
  const ghostWrap = document.getElementById('homeGhostArt');
  clearChildren(ghostWrap);
  ghostWrap.appendChild(createGhostSVGElement(skin, 98));
  const cleanBadge = String(badge || '换装').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim() || '换装';
  document.getElementById('ghostBadgeLabel').textContent = cleanBadge;

  // Cycle Switcher Links
  const activeCycleMode = state.cycleMode || 'month';
  document.querySelectorAll('.cycle-pill[data-cycle]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-cycle') === activeCycleMode);
  });

  // Hero: Current Cycle Spent (airy medium integer + muted decimal!)
  const titleEl = document.getElementById('homeCycleTitle');
  if (titleEl) {
    titleEl.textContent = m.cycle.title + (state.includeFixedInHero && m.unpaidFixedReserveCents > 0 ? '（含固定刚需）' : '');
  }
  renderHeroMoney(document.getElementById('homeDisposable'), m.heroSpentCents);

  // Single concise concept metadata line: "12.05–01.04 · 距上限还剩 ¥4,314"
  const rangeEl = document.getElementById('homeCycleRange');
  if (rangeEl) {
    if (m.capCents > 0) {
      const over = m.heroSpentCents > m.capCents;
      rangeEl.textContent = over
        ? `${m.cycle.rangeLabel} · 已超出上限 ${formatMoney(m.heroSpentCents - m.capCents, { trimZeroCents: true })}`
        : `${m.cycle.rangeLabel} · 距上限还剩 ${formatMoney(m.remainingCapCents, { trimZeroCents: true })}`;
    } else {
      rangeEl.textContent = `${m.cycle.rangeLabel} · ${m.cycleCount} 笔 · ${m.isPaydayToday ? '今天是发薪日' : `距发薪 ${m.daysToPayday} 天`}`;
    }
  }
  document.getElementById('homePaydayCountdown').textContent = m.isPaydayToday ? '今天是发薪日' : `距发薪 ${m.daysToPayday} 天`;

  const capMini = document.getElementById('homeCapMiniLabel');
  if (capMini) {
    capMini.textContent = m.capCents > 0 ? `上限 ${formatMoney(m.capCents, { trimZeroCents: true })}` : '设上限';
  }

  // Whisper-quiet Fixed Bills Toggle Link (only shown when unpaid fixed bills remain)
  const fixedWrap = document.getElementById('homeFixedToggleWrap');
  const fixedBtn = document.getElementById('homeFixedToggleBtn');
  if (fixedWrap && fixedBtn) {
    if (state.fixedBills.length > 0 && m.unpaidFixedReserveCents > 0) {
      fixedWrap.classList.remove('hidden');
      if (state.includeFixedInHero) {
        fixedBtn.textContent = '只看日常';
        fixedBtn.style.color = 'var(--accent-lavender)';
        fixedBtn.style.fontWeight = '500';
      } else {
        fixedBtn.textContent = `+ 固定刚需`;
        fixedBtn.style.color = 'var(--text-muted)';
        fixedBtn.style.fontWeight = '400';
      }
    } else {
      fixedWrap.classList.add('hidden');
    }
  }

  // Optional Spending Cap Slim Progress Bar
  const capWrap = document.getElementById('homeCapProgressWrap');
  if (capWrap) {
    if (m.capCents > 0) {
      capWrap.classList.remove('hidden');
      const pct = Math.min(100, Math.round((m.heroSpentCents / m.capCents) * 100));
      const over = m.heroSpentCents > m.capCents;
      const capBar = document.getElementById('homeCapBar');
      if (capBar) {
        capBar.style.width = Math.max(4, pct) + '%';
        capBar.style.backgroundColor = over ? 'var(--accent-warm)' : (pct >= 85 ? 'var(--accent-amber)' : 'var(--accent-sage)');
      }
      const capHint = document.getElementById('homeCapHint');
      if (capHint) {
        capHint.textContent = over
          ? `已超出上限 ${formatMoney(m.heroSpentCents - m.capCents)}（${pct}%）`
          : `已用 ${pct}% · 距上限还剩 ${formatMoney(m.remainingCapCents)}`;
      }
    } else {
      capWrap.classList.add('hidden');
    }
  }

  // Contextual Living Ghost Speech Bubble (quietly alive when not poked!)
  const bubbleEl = document.getElementById('ghostBubble');
  if (bubbleEl && !bubbleTimer) {
    const unclaimedCnt = state.transactions.filter(t => t.kind === 'expense' && t.needsClaim && !t.isSelfTest).length;
    let ambientLine = '今天也辛苦啦';
    if (unclaimedCnt > 0) {
      ambientLine = `抓到 ${unclaimedCnt} 笔等你认领`;
    } else if (m.isPaydayToday) {
      ambientLine = '发薪日快乐，犒劳一下';
    } else if (m.todaySpentCents === 0) {
      ambientLine = '今天还没花钱，很稳哦';
    } else if (m.capCents > 0 && m.heroSpentCents > m.capCents) {
      ambientLine = '最近有点放飞，缓两天';
    } else if (m.capCents > 0 && m.dailySafeCents > 0 && m.todaySpentCents <= m.dailySafeCents) {
      ambientLine = '今天花得少哦';
    }
    bubbleEl.textContent = ambientLine;
    bubbleEl.classList.add('show');
  }

  document.getElementById('quickInput').placeholder = '如 地铁6 午饭28 奶茶18';

  // Smart 1-Tap Claim Card for blind auto-captured notifications
  renderHomeClaimCard();

  // Today's Spend + Today/Recent Native List
  const todayISO = getTodayISO();
  const todayFixedOutCents = state.transactions
    .filter(t => t.kind === 'expense' && (t.date || '').startsWith(todayISO) && (/房租|房贷|物业|水电|燃气/.test(t.merchant || '') || txCents(t) >= 200000 && t.feeling === 'essential'))
    .reduce((sum, t) => sum + txCents(t), 0);
  const todayDailyCents = Math.max(0, m.todaySpentCents - todayFixedOutCents);

  document.getElementById('todaySafeLabel').textContent = `${m.todayCount} 笔`;
  document.getElementById('todaySpentVal').textContent = formatMoney(m.todaySpentCents);
  const bar = document.getElementById('todayPaceBar');
  if (todayFixedOutCents > 0) {
    bar.style.width = m.capCents > 0 && m.dailySafeCents > 0 ? Math.max(12, Math.min(100, (todayDailyCents / m.dailySafeCents) * 100)) + '%' : '36%';
    bar.style.backgroundColor = 'var(--accent-sage)';
    document.getElementById('todayStatusHint').textContent = todayDailyCents > 0
      ? `含固定大额 · 日常 ${formatMoney(todayDailyCents)}`
      : '含固定刚需支出';
  } else if (m.capCents > 0 && m.dailySafeCents > 0) {
    const pct = Math.min(100, (m.todaySpentCents / m.dailySafeCents) * 100);
    bar.style.width = Math.max(4, pct) + '%';
    bar.style.backgroundColor = m.todaySpentCents > m.dailySafeCents ? 'var(--accent-warm)' : 'var(--accent-sage)';
    document.getElementById('todayStatusHint').textContent = m.todaySpentCents > m.dailySafeCents
      ? `今日偏高 · 参考 ${formatMoney(m.dailySafeCents, { trimZeroCents: true })}/天`
      : `参考 ${formatMoney(m.dailySafeCents, { trimZeroCents: true })}/天`;
  } else {
    bar.style.width = m.todaySpentCents > 0 ? '36%' : '4%';
    bar.style.backgroundColor = 'var(--accent-sage)';
    document.getElementById('todayStatusHint').textContent = m.todaySpentCents > 0 ? '今天已记清' : '今天还没花钱';
  }

  // Render Today's Entries (or Latest 3 Entries if none today)
  const latestBox = document.getElementById('latestTxBox');
  clearChildren(latestBox);
  const todayTxs = state.transactions.filter(t => (t.date || '').startsWith(todayISO));
  const displayTxs = todayTxs.length > 0 ? todayTxs.slice(0, 4) : state.transactions.slice(0, 3);
  if (displayTxs.length > 0) {
    displayTxs.forEach(t => {
      latestBox.appendChild(buildTxRowNode(t, { compactDate: todayTxs.length > 0 }));
    });
  } else {
    latestBox.appendChild(el('div', { className: 'text-xs text-muted', style: 'padding:14px 0; text-align:center;' }, '还没有记录，点下方「+ 记一笔」或去账单箱导入'));
  }

  // Module 2: Home Single-Card 7-Day Reflection
  renderHomeReflectionCard();

  // Module 3: Upcoming Due Reminder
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

  // Gentle guilt-free greeting if user returns after >= 3 days gap
  if (!returnGreetingShown && state.transactions.length > 0 && currentTab === 'home') {
    const latestDay = (state.transactions[0]?.date || '').slice(0, 10);
    if (latestDay && diffCalendarDays(latestDay, getTodayISO()) >= 3) {
      returnGreetingShown = true;
      setTimeout(() => showGhostBubble('忙坏了吧，没记也没关系'), 450);
    }
  }

  renderAndroidCaptureUI();
}

// ==================== LEDGER, DATE-GROUPED CARDS, SEARCH & PAGINATION ====================
function renderLedger() {
  const m = getMetrics();
  const totalAccCount = m.liquidAccounts.length + m.creditAccounts.length;
  const netEl = document.getElementById('netAssetsVal');
  const sumEl = document.getElementById('ledgerAccountsSummaryLine');
  if (netEl) netEl.textContent = m.calibratedCount > 0 ? formatMoney(m.netAssetsCents) : `${totalAccCount} 个账户`;
  if (sumEl) {
    sumEl.textContent = m.calibratedCount > 0
      ? `已核对 ${m.calibratedCount}/${totalAccCount} 个 · 点开更新余额或还款`
      : '选填 · 点开核对余额或记还款';
  }
  const liqTotEl = document.getElementById('liquidTotalVal');
  const credTotEl = document.getElementById('creditTotalVal');
  if (liqTotEl) liqTotEl.textContent = m.calibratedCount > 0 ? formatMoney(m.liquidTotalCents) : '';
  if (credTotEl) credTotEl.textContent = m.creditTotalCents > 0 ? `待还 ${formatMoney(m.creditTotalCents)}` : '';

  const liqGrid = document.getElementById('liquidAccountGrid');
  clearChildren(liqGrid);
  m.liquidAccounts.forEach(acc => {
    liqGrid.appendChild(
      el('button', {
        type: 'button',
        className: 'account-mini-card',
        onClick: () => openReconcileModal(acc.id)
      },
        el('div', { className: 'text-xs font-medium text-sub truncate' }, getAccLabel(acc)),
        el('div', { className: 'text-sm font-semibold tabular-nums', style: `color:${acc.isCalibrated ? 'var(--text-main)' : 'var(--text-muted)'};` },
          acc.isCalibrated ? formatMoney(acc.currentValueCents) : '未核对'
        ),
        el('div', { className: 'text-2xs', style: 'color:var(--accent-lavender);' }, acc.isCalibrated ? '更新余额 ›' : '填入余额 ›')
      )
    );
  });

  document.getElementById('creditSection').classList.toggle('hidden', m.creditAccounts.length === 0);
  const credGrid = document.getElementById('creditAccountGrid');
  clearChildren(credGrid);
  m.creditAccounts.forEach(acc => {
    const valLabel = !acc.isCalibrated
      ? '未核对'
      : (acc.surplusCents > 0 ? `多还 +${formatMoney(acc.surplusCents)}` : `待还 ${formatMoney(acc.currentValueCents)}`);
    credGrid.appendChild(
      el('div', { className: 'account-mini-card', style: 'min-width:164px; max-width:200px;' },
        el('div', { className: 'row-between text-xs', style: 'gap:6px;' },
          el('span', { className: 'font-medium text-sub truncate' }, getAccLabel(acc)),
          el('span', { className: 'text-2xs text-muted', style: 'flex-shrink:0;' }, `${acc.dueDay || 22}号还`)
        ),
        el('div', { className: 'text-sm font-semibold tabular-nums', style: `color:${acc.isCalibrated ? (acc.surplusCents > 0 ? 'var(--accent-sage)' : 'var(--accent-warm)') : 'var(--text-muted)'};` }, valLabel),
        el('div', { className: 'row-between text-2xs', style: 'padding-top:4px; margin-top:2px; border-top:1px solid var(--border-hairline);' },
          el('button', { type: 'button', style: 'color:var(--text-sub); padding:2px 0;', onClick: () => openReconcileModal(acc.id) }, '核对'),
          el('button', {
            type: 'button',
            className: 'font-medium',
            style: 'color:var(--accent-sage); padding:2px 0;',
            onClick: () => openTransferModal(acc.id, centsToYuan(acc.currentValueCents).toFixed(2))
          }, '去还款 →')
        )
      )
    );
  });

  // Populate clean month selector dynamically from transactions
  const monthSel = document.getElementById('ledgerMonthInput');
  if (monthSel && monthSel.tagName === 'SELECT') {
    const monthsSet = new Set();
    state.transactions.forEach(t => {
      const ym = (t.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) monthsSet.add(ym);
    });
    const months = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
    clearChildren(monthSel);
    monthSel.appendChild(el('option', { value: '' }, '全部月份'));
    months.forEach(ym => {
      const [y, mo] = ym.split('-');
      monthSel.appendChild(el('option', { value: ym }, `${y}年${Number(mo)}月`));
    });
    monthSel.value = months.includes(ledgerMonthFilter) ? ledgerMonthFilter : '';
    if (!months.includes(ledgerMonthFilter)) ledgerMonthFilter = '';
  }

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
          padding: '5px 13px',
          backgroundColor: on ? 'var(--btn-primary-bg)' : 'var(--bg-card)',
          color: on ? '#FFFFFF' : 'var(--text-sub)',
          boxShadow: on ? 'none' : 'var(--shadow-card)'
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
      const hay = `${t.merchant || ''} ${normalizeCategory(t.category)} ${t.date || ''} ${amtStr}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('ledgerCountBadge').textContent = `(${list.length})`;
  document.getElementById('ledgerChevron').style.transform = ledgerCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
  document.getElementById('ledgerSearchRow')?.classList.toggle('hidden', ledgerCollapsed);
  document.getElementById('ledgerFilterRow')?.classList.toggle('hidden', ledgerCollapsed);

  const wrap = document.getElementById('ledgerListWrap');
  wrap.classList.toggle('hidden', ledgerCollapsed);
  clearChildren(wrap);

  const shown = list.slice(0, ledgerPageLimit);
  if (shown.length === 0) {
    wrap.appendChild(
      el('div', { className: 'card text-xs text-muted', style: 'text-align:center; padding:32px 16px;' },
        q || ledgerMonthFilter ? '没有匹配的记录' : '还没有记账记录'
      )
    );
  } else {
    // Group chronologically by day (今天 / 昨天 / 12月13日 周日)
    const dayGroups = [];
    const dayMap = new Map();
    shown.forEach(t => {
      const dayKey = (t.date || '').slice(0, 10) || 'unknown';
      if (!dayMap.has(dayKey)) {
        const g = { dayKey, items: [], spendCents: 0 };
        dayMap.set(dayKey, g);
        dayGroups.push(g);
      }
      const g = dayMap.get(dayKey);
      g.items.push(t);
      if (t.kind === 'expense') g.spendCents += txCents(t);
    });

    dayGroups.forEach(g => {
      const summaryTxt = g.spendCents > 0
        ? `共 ${g.items.length} 笔 · 支出 ${formatMoney(g.spendCents)}`
        : `共 ${g.items.length} 笔`;
      const dayCard = el('div', { className: 'card divider-list', style: 'padding:4px 16px;' });
      g.items.forEach(t => dayCard.appendChild(buildTxRowNode(t, { compactDate: true })));

      wrap.appendChild(
        el('div', { className: 'stack-sm' },
          el('div', { className: 'section-label-row' },
            el('span', { className: 'text-xs font-semibold text-sub' }, formatDayGroupLabel(g.dayKey)),
            el('span', { className: 'text-2xs text-muted tabular-nums' }, summaryTxt)
          ),
          dayCard
        )
      );
    });
  }

  const moreWrap = document.getElementById('ledgerLoadMoreWrap');
  const moreBtn = document.getElementById('ledgerLoadMoreBtn');
  if (moreWrap && moreBtn) {
    const remaining = list.length - shown.length;
    if (!ledgerCollapsed && remaining > 0) {
      moreWrap.classList.remove('hidden');
      moreBtn.textContent = `加载更多（还有 ${remaining} 笔）`;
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

let pendingDustReasonTxId = null;

function setReflection(txId, val) {
  if (!commitMutation(s => {
    const t = s.transactions.find(x => x.id === txId);
    if (!t) return;
    t.reflection = val;
    if (val !== 'dust') t.dustReason = null;
  })) return;

  if (val === 'worth') {
    pendingDustReasonTxId = null;
    showToast('✨ 已记入「真香」图谱');
  } else if (val === 'ok') {
    pendingDustReasonTxId = null;
    showToast('已记录：表现一般');
  } else {
    pendingDustReasonTxId = txId;
    showToast('已记为踩雷，可顺手选个原因（也可直接跳过）');
  }
  renderHome();
  renderReports();
  renderLedger();
}

function setDustReason(txId, reason) {
  if (reason) {
    if (!commitMutation(s => {
      const t = s.transactions.find(x => x.id === txId);
      if (t) t.dustReason = reason;
    })) return;
    showToast(`已记下踩雷原因：「${reason}」`);
  }
  pendingDustReasonTxId = null;
  renderHome();
  renderReports();
  renderLedger();
}

function isTxEligibleFor7DayReflection(t, todayISO, thCents) {
  if (!t || t.kind !== 'expense') return false;
  const normFeel = normalizeFeeling(t.feeling);
  if (normFeel === 'essential') return false;
  // Tagged 'try' (试试看) ALWAYS enters 7-day reflection even if below threshold!
  if (normFeel !== 'try' && txCents(t) < thCents) return false;
  if (t.reflection) return false;
  if (skippedReflectionIds.has(t.id)) return false;
  const txDay = (t.date || '').slice(0, 10);
  if (!txDay) return false;
  const elapsed = diffCalendarDays(txDay, todayISO);
  // Strictly require at least 7 local calendar days elapsed! (Day 0..6 NEVER appear!)
  if (elapsed < 7) return false;
  if (t.source === 'import' && elapsed > 90) return false;
  return true;
}

function buildReflectionPromptNode(pendingRef, todayISO, isHomeCompact = false) {
  // Optional 1-tap dust reason strip right after user tapped '踩雷吃灰'
  if (pendingDustReasonTxId) {
    const dustTx = state.transactions.find(x => x.id === pendingDustReasonTxId);
    if (dustTx) {
      return el('div', { className: 'stack-sm text-xs' },
        el('div', { className: 'row-between' },
          el('span', { className: 'font-semibold', style: 'color:var(--accent-warm);' }, `「${dustTx.merchant}」踩雷原因（可选）`),
          el('button', { type: 'button', className: 'text-2xs text-muted', style: 'padding:2px 6px;', onClick: () => setDustReason(dustTx.id, null) }, '直接完成')
        ),
        el('div', { className: 'row-wrap', style: 'gap:6px;' },
          DUST_REASONS.map(r => el('button', {
            type: 'button',
            className: 'dust-reason-chip btn-tactile',
            onClick: () => setDustReason(dustTx.id, r)
          }, r))
        )
      );
    }
    pendingDustReasonTxId = null;
  }

  if (!pendingRef) return null;
  const daysAgo = diffCalendarDays((pendingRef.date || '').slice(0, 10), todayISO);
  const normFeel = normalizeFeeling(pendingRef.feeling);
  const oldFeel = FEELINGS.find(f => f.id === normFeel)?.label || '普通记录';
  const feelHint = normFeel !== 'neutral' ? `（当时标了「${oldFeel}」）` : '';

  return el('div', { className: isHomeCompact ? 'stack-sm text-xs' : 'subtle-row stack-sm text-xs' },
    isHomeCompact
      ? el('div', { className: 'row-between' },
          el('span', { className: 'text-2xs font-semibold', style: 'color:var(--accent-lavender);' }, `7 天后轻轻问一句`),
          el('button', {
            type: 'button',
            className: 'text-2xs text-muted',
            style: 'padding:2px 6px;',
            onClick: () => { skippedReflectionIds.add(pendingRef.id); renderHome(); renderReports(); }
          }, '先跳过')
        )
      : null,
    el('div', { style: 'line-height:1.55;' },
      `${daysAgo} 天前那笔 `,
      el('strong', null, `「${pendingRef.merchant} · ${formatMoney(txCents(pendingRef))}」`),
      `${feelHint}，现在回头看觉得值吗？`
    ),
    el('div', { className: 'row-wrap', style: 'gap:6px;' },
      el('button', {
        type: 'button',
        className: 'btn-tactile',
        style: 'flex:1; min-width:66px; padding:8px 6px; border-radius:12px; background-color:var(--accent-sage-soft); color:var(--accent-sage); font-weight:600;',
        onClick: () => setReflection(pendingRef.id, 'worth')
      }, '真值'),
      el('button', {
        type: 'button',
        className: 'btn-tactile',
        style: 'flex:1; min-width:66px; padding:8px 6px; border-radius:12px; background-color:var(--bg-card); color:var(--text-sub); border:1px solid var(--border-hairline);',
        onClick: () => setReflection(pendingRef.id, 'ok')
      }, '一般'),
      el('button', {
        type: 'button',
        className: 'btn-tactile',
        style: 'flex:1; min-width:74px; padding:8px 6px; border-radius:12px; background-color:var(--accent-warm-soft); color:var(--accent-warm); font-weight:600;',
        onClick: () => setReflection(pendingRef.id, 'dust')
      }, '踩雷吃灰'),
      !isHomeCompact ? el('button', {
        type: 'button',
        className: 'text-2xs text-muted',
        style: 'padding:6px 8px;',
        onClick: () => { skippedReflectionIds.add(pendingRef.id); renderHome(); renderReports(); }
      }, '先跳过') : null
    )
  );
}

// ==================== SMART 1-TAP CLAIMING & RECURRING HABIT ENGINE ====================
let claimCardSnoozed = false;
let claimCustomInputOpenTxId = null;

const QUICK_CLAIM_PRESETS = [
  { label: '餐饮', merchant: '日常餐饮', category: '餐饮美食', feeling: 'neutral' },
  { label: '饮品', merchant: '咖啡茶饮', category: '咖啡茶饮', feeling: 'neutral' },
  { label: '交通', merchant: '停车/出行', category: '交通出行', feeling: 'essential' },
  { label: '购物', merchant: '网购消费', category: '网购服饰', feeling: 'try' }
];
const QUICK_CLAIM_EXTRA = [
  { label: '超市', merchant: '超市日用', category: '超市便利', feeling: 'essential' },
  { label: '居家', merchant: '居家日常', category: '居家通讯', feeling: 'essential' }
];

function getHourBucket(dateStr) {
  const m = String(dateStr || '').match(/\s(\d{2}):\d{2}/);
  if (!m) return 'any';
  const h = Number(m[1]);
  if (h >= 5 && h <= 10) return 'morning';
  if (h >= 11 && h <= 14) return 'lunch';
  if (h >= 15 && h <= 16) return 'afternoon';
  if (h >= 17 && h <= 21) return 'evening';
  return 'night';
}

function findSmartClaimPattern(amountCents, dateStr, patterns) {
  if (!Array.isArray(patterns) || !amountCents) return null;
  const bucket = getHourBucket(dateStr);
  // 1. Exact amount + same time-of-day window (e.g. evening ¥15 parking, morning ¥18 coffee)
  const exactWindow = patterns.find(p => p.amountCents === amountCents && (p.hourBucket === bucket || p.hourBucket === 'any'));
  if (exactWindow) return exactWindow;
  // 2. Exact amount across any time if marked autoApply or confirmed >= 2 times
  return patterns.find(p => p.amountCents === amountCents && (p.autoApply || (p.count || 0) >= 2)) || null;
}

function recordClaimPatternInState(s, amountCents, dateStr, merchant, category, feeling, rememberHabit) {
  if (!amountCents || !merchant) return;
  if (!Array.isArray(s.learnedRules.claimPatterns)) s.learnedRules.claimPatterns = [];
  const bucket = getHourBucket(dateStr);
  const existing = s.learnedRules.claimPatterns.find(p =>
    p.amountCents === amountCents && (p.hourBucket === bucket || p.merchant === merchant)
  );
  if (existing) {
    existing.merchant = merchant;
    existing.category = normalizeCategory(category);
    existing.feeling = normalizeFeeling(feeling);
    existing.count = (existing.count || 1) + 1;
    if (rememberHabit || existing.count >= 2) existing.autoApply = true;
    if (existing.hourBucket !== bucket) existing.hourBucket = 'any';
  } else if (rememberHabit) {
    s.learnedRules.claimPatterns.unshift({
      id: `cp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      amountCents,
      hourBucket: bucket,
      merchant,
      category: normalizeCategory(category),
      feeling: normalizeFeeling(feeling),
      count: 1,
      autoApply: true
    });
  } else {
    // Passively remember 1st claim so next time the same amount+time arrives we can show "✨ 猜是：..."
    s.learnedRules.claimPatterns.unshift({
      id: `cp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      amountCents,
      hourBucket: bucket,
      merchant,
      category: normalizeCategory(category),
      feeling: normalizeFeeling(feeling),
      count: 1,
      autoApply: false
    });
  }
  if (s.learnedRules.claimPatterns.length > 40) {
    s.learnedRules.claimPatterns = s.learnedRules.claimPatterns.slice(0, 40);
  }
}

function applyClaimToTransaction(txId, merchant, category, feeling, rememberHabit) {
  let claimedAmt = 0;
  const ok = commitMutation(s => {
    const t = s.transactions.find(x => x.id === txId);
    if (!t) return;
    claimedAmt = txCents(t);
    t.merchant = merchant;
    t.category = normalizeCategory(category);
    if (feeling) t.feeling = normalizeFeeling(feeling);
    t.needsClaim = false;
    recordClaimPatternInState(s, claimedAmt, t.date, merchant, t.category, t.feeling, rememberHabit);
  });
  if (ok) {
    claimCustomInputOpenTxId = null;
    renderAll();
    showToast(rememberHabit
      ? `已认领为「${merchant}」· 下次同金额将自动记 ✓`
      : `已归类为「${merchant}」✓`
    );
  }
}

function syncNativeUnclaimedCount() {
  const unclaimed = state.transactions.filter(t => t.kind === 'expense' && t.needsClaim && !t.isSelfTest).length;
  try { window.GhostAndroid?.syncUnclaimedCount?.(unclaimed); } catch (e) {}
  return unclaimed;
}

function renderHomeClaimCard() {
  const card = document.getElementById('homeClaimCard');
  syncNativeUnclaimedCount();
  if (!card) return;
  clearChildren(card);

  const pendingList = state.transactions.filter(t => t.kind === 'expense' && t.needsClaim);
  if (pendingList.length === 0 || claimCardSnoozed) {
    card.classList.add('hidden');
    return;
  }

  const tx = pendingList[0];
  const acc = state.accounts.find(a => a.id === tx.accountId);
  const cents = txCents(tx);
  const smartGuess = findSmartClaimPattern(cents, tx.date, state.learnedRules.claimPatterns);
  let rememberHabit = cents <= 5000; // Recurring small amounts (e.g. parking ¥15, coffee ¥18) default-checked

  card.classList.remove('hidden');

  // Airy Header Row matching concept ("抓到 1 笔消费，点一下标分类" + subtle right amount/action)
  card.appendChild(
    el('div', { className: 'row-between', style: 'gap:8px;' },
      el('div', { className: 'font-medium', style: 'font-size:15px; color:var(--accent-lavender);' },
        tx.isSelfTest ? '收到一条测试通知' : `抓到 ${pendingList.length} 笔消费，点一下标分类`
      ),
      tx.isSelfTest
        ? el('button', {
            type: 'button',
            className: 'text-2xs font-medium',
            style: 'color:var(--accent-warm); padding:2px 6px; flex-shrink:0;',
            onClick: () => {
              if (commitMutation(s => { s.transactions = s.transactions.filter(x => x.id !== tx.id); })) {
                renderAll();
                showToast('测试记录已清除 ✓');
              }
            }
          }, '删除测试')
        : el('button', {
            type: 'button',
            className: 'text-2xs text-muted',
            style: 'padding:2px 4px; flex-shrink:0;',
            onClick: () => { claimCardSnoozed = true; renderHomeClaimCard(); }
          }, '稍后')
    )
  );

  // Subtle metadata chip row (time · card · amount)
  const stamp = (tx.date || '').length > 10 ? (tx.date || '').slice(11, 16) : (tx.date || '').slice(5);
  card.appendChild(
    el('div', { className: 'row-between text-xs', style: 'margin-top:-2px;' },
      el('span', { className: 'text-muted truncate' }, `${stamp} · ${acc ? getAccLabel(acc) : tx.merchant}`),
      el('span', { className: 'font-medium tabular-nums', style: 'color:var(--text-main); flex-shrink:0;' }, formatMoney(cents))
    )
  );

  // Smart Guess Pill (if habit matched!)
  if (smartGuess) {
    card.appendChild(
      el('button', {
        type: 'button',
        className: 'btn-sage btn-tactile',
        style: 'width:100%; justify-content:space-between; padding:9px 14px; font-size:12px;',
        onClick: () => applyClaimToTransaction(tx.id, smartGuess.merchant, smartGuess.category, smartGuess.feeling, true)
      },
        el('span', null, `猜是：${smartGuess.merchant}（${smartGuess.category}）`),
        el('span', { style: 'opacity:0.9;' }, '确认 ✓')
      )
    );
  }

  // Spacious 4-across 54px plush watercolor pastel category circles (matching concept!)
  const pillGrid = el('div', { className: 'claim-cat-grid' });
  QUICK_CLAIM_PRESETS.forEach(p => {
    pillGrid.appendChild(
      el('button', {
        type: 'button',
        className: 'claim-cat-btn',
        onClick: () => applyClaimToTransaction(tx.id, p.merchant, p.category, p.feeling, rememberHabit)
      },
        createCategoryIconCircle(p.category, 25),
        el('span', { className: 'text-xs font-medium', style: 'color:var(--text-sub);' }, p.label)
      )
    );
  });
  card.appendChild(pillGrid);

  // Whisper-quiet secondary footer: Remember habit + Extra quick links (超市 / 居家 / 写一句…)
  const rememberBtn = el('button', {
    type: 'button',
    className: 'text-2xs',
    style: `display:inline-flex; align-items:center; gap:4px; padding:3px 0; color:${rememberHabit ? 'var(--accent-sage)' : 'var(--text-muted)'}; font-weight:${rememberHabit ? '500' : '400'};`,
    onClick: () => {
      rememberHabit = !rememberHabit;
      rememberBtn.textContent = `${rememberHabit ? '☑' : '☐'} 记住习惯`;
      rememberBtn.style.color = rememberHabit ? 'var(--accent-sage)' : 'var(--text-muted)';
      rememberBtn.style.fontWeight = rememberHabit ? '500' : '400';
    }
  }, `${rememberHabit ? '☑' : '☐'} 记住习惯`);

  const extraWrap = el('div', { className: 'row-center', style: 'gap:10px;' });
  QUICK_CLAIM_EXTRA.forEach(p => {
    extraWrap.appendChild(
      el('button', {
        type: 'button',
        className: 'text-2xs text-muted',
        style: 'padding:3px 2px;',
        onClick: () => applyClaimToTransaction(tx.id, p.merchant, p.category, p.feeling, rememberHabit)
      }, p.label)
    );
  });
  extraWrap.appendChild(
    el('button', {
      type: 'button',
      className: 'text-2xs font-medium',
      style: 'color:var(--accent-lavender); padding:3px 2px;',
      onClick: () => {
        claimCustomInputOpenTxId = claimCustomInputOpenTxId === tx.id ? null : tx.id;
        renderHomeClaimCard();
      }
    }, claimCustomInputOpenTxId === tx.id ? '收起' : '写一句…')
  );

  card.appendChild(
    el('div', { className: 'row-between', style: 'padding-top:6px; border-top:1px solid var(--border-hairline);' },
      rememberBtn,
      extraWrap
    )
  );

  // Optional inline custom note box (e.g. "下班停车费" / "复古卫衣")
  if (claimCustomInputOpenTxId === tx.id) {
    const inp = el('input', {
      type: 'text',
      className: 'input-box text-xs',
      style: 'flex:1; min-width:0; padding:8px 11px;',
      placeholder: '买了啥？如 停车费 / 瑞幸 / 卫衣'
    });
    const submitCustom = () => {
      const txt = inp.value.trim();
      if (!txt) return;
      const cat = classifyMerchant(txt, txt);
      const isEss = /停车|泊车|车场|地铁|公交|房租|物业|水电|超市/.test(txt);
      applyClaimToTransaction(tx.id, txt, cat, isEss ? 'essential' : 'neutral', rememberHabit);
    };
    inp.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); submitCustom(); }
    });
    card.appendChild(
      el('div', { className: 'row-center', style: 'gap:6px; margin-top:2px;' },
        inp,
        el('button', { type: 'button', className: 'btn-primary btn-tactile', style: 'padding:7px 12px; font-size:12px;', onClick: submitCustom }, '保存')
      )
    );
    setTimeout(() => inp.focus(), 40);
  }
}

function renderHomeReflectionCard() {
  const card = document.getElementById('homeReflectionCard');
  if (!card) return;
  clearChildren(card);
  const todayISO = getTodayISO();
  const thCents = state.guardThresholdCents || 15000;
  const pendingRef = pendingDustReasonTxId
    ? null
    : state.transactions.find(t => isTxEligibleFor7DayReflection(t, todayISO, thCents));

  const node = buildReflectionPromptNode(pendingRef, todayISO, true);
  if (node) {
    card.classList.remove('hidden');
    card.appendChild(node);
  } else {
    card.classList.add('hidden');
  }
}

function renderReflectionAtlas() {
  const box = document.getElementById('reflectionAtlasBody');
  const badge = document.getElementById('atlasSummaryBadge');
  if (!box) return;
  clearChildren(box);

  const reviewed = state.transactions.filter(t => t.kind === 'expense' && t.reflection);
  if (reviewed.length === 0) {
    if (badge) badge.textContent = '回看 1 笔后自动生成';
    box.appendChild(el('div', { className: 'text-xs text-muted', style: 'line-height:1.6;' },
      '消费满 7 天后在首页顺手点一下「真值 / 踩雷吃灰」，这里会帮你统计你在哪些品类最容易买回家吃灰、哪些花得最稳。'
    ));
    return;
  }

  const worthList = reviewed.filter(t => t.reflection === 'worth');
  const dustList = reviewed.filter(t => t.reflection === 'dust');
  const dustTotalCents = dustList.reduce((s, t) => s + txCents(t), 0);
  if (badge) badge.textContent = `已回看 ${reviewed.length} 笔 · 真值 ${worthList.length} / 踩雷 ${dustList.length}`;

  // Group dust by category + top reason
  const dustByCat = new Map();
  dustList.forEach(t => {
    const c = normalizeCategory(t.category);
    const cur = dustByCat.get(c) || { count: 0, cents: 0, reasons: {}, items: [] };
    cur.count++;
    cur.cents += txCents(t);
    if (t.dustReason) cur.reasons[t.dustReason] = (cur.reasons[t.dustReason] || 0) + 1;
    cur.items.push(t);
    dustByCat.set(c, cur);
  });

  // Group worth by category
  const worthByCat = new Map();
  worthList.forEach(t => {
    const c = normalizeCategory(t.category);
    const cur = worthByCat.get(c) || { count: 0, cents: 0 };
    cur.count++;
    cur.cents += txCents(t);
    worthByCat.set(c, cur);
  });

  if (dustList.length > 0) {
    const sortedDust = Array.from(dustByCat.entries()).sort((a, b) => b[1].count - a[1].count || b[1].cents - a[1].cents);
    const dustCard = el('div', { className: 'subtle-row stack-sm text-xs', style: 'background-color:var(--accent-warm-soft); border-color:color-mix(in srgb, var(--accent-warm) 35%, transparent);' },
      el('div', { className: 'row-between' },
        el('span', { className: 'font-semibold', style: 'color:var(--accent-warm);' }, `容易踩雷吃灰（累计 ${dustList.length} 笔 · ${formatMoney(dustTotalCents)}）`),
        el('span', { className: 'text-2xs text-muted' }, '下次下单前心里有数')
      )
    );
    sortedDust.forEach(([cat, info]) => {
      const topReasons = Object.entries(info.reasons).sort((a, b) => b[1] - a[1]).map(x => `${x[0]}×${x[1]}`).join(' / ');
      dustCard.appendChild(
        el('div', { className: 'row-between', style: 'padding:4px 0;' },
          el('div', { style: 'min-width:0;' },
            el('span', { className: 'font-medium' }, `${cat} `),
            el('span', { className: 'text-2xs text-sub' }, `踩雷 ${info.count} 次` + (topReasons ? ` · ${topReasons}` : ''))
          ),
          el('span', { className: 'font-semibold tabular-nums', style: 'color:var(--accent-warm); flex-shrink:0;' }, formatMoney(info.cents))
        )
      );
    });
    box.appendChild(dustCard);
  }

  if (worthList.length > 0) {
    const sortedWorth = Array.from(worthByCat.entries()).sort((a, b) => b[1].count - a[1].count || b[1].cents - a[1].cents);
    const worthCard = el('div', { className: 'subtle-row stack-sm text-xs', style: 'background-color:var(--accent-sage-soft); border-color:color-mix(in srgb, var(--accent-sage) 35%, transparent);' },
      el('div', { className: 'row-between' },
        el('span', { className: 'font-semibold', style: 'color:var(--accent-sage);' }, `买完依然觉得真值（${worthList.length} 笔）`),
        el('span', { className: 'text-2xs text-muted' }, '花得最稳的方向')
      )
    );
    sortedWorth.slice(0, 4).forEach(([cat, info]) => {
      const catTotalReviewed = reviewed.filter(t => normalizeCategory(t.category) === cat).length;
      const rate = Math.round((info.count / Math.max(1, catTotalReviewed)) * 100);
      worthCard.appendChild(
        el('div', { className: 'row-between', style: 'padding:4px 0;' },
          el('span', null, `${cat} `, el('span', { className: 'text-2xs text-sub' }, `${info.count} 笔 · 真香率 ${rate}%`)),
          el('span', { className: 'font-semibold tabular-nums', style: 'color:var(--accent-sage); flex-shrink:0;' }, formatMoney(info.cents))
        )
      );
    });
    box.appendChild(worthCard);
  }
}

function renderReports() {
  const bM = document.getElementById('repBtnMonth');
  const bY = document.getElementById('repBtnYear');
  bM?.classList.toggle('active', reportMode === 'month');
  bY?.classList.toggle('active', reportMode === 'year');

  renderCategoryPie();
  renderReflectionAtlas();

  const todayISO = getTodayISO();
  const thCents = state.guardThresholdCents || 15000;
  const refBody = document.getElementById('reflectionBody');
  clearChildren(refBody);

  const pendingRef = pendingDustReasonTxId
    ? null
    : state.transactions.find(t => isTxEligibleFor7DayReflection(t, todayISO, thCents));
  const waitingUnder7Count = state.transactions.filter(t => {
    if (!t || t.kind !== 'expense' || normalizeFeeling(t.feeling) === 'essential' || t.reflection) return false;
    if (normalizeFeeling(t.feeling) !== 'try' && txCents(t) < thCents) return false;
    const elapsed = diffCalendarDays((t.date || '').slice(0, 10), todayISO);
    return elapsed >= 0 && elapsed < 7;
  }).length;

  const promptNode = buildReflectionPromptNode(pendingRef, todayISO, false);
  if (promptNode) {
    refBody.appendChild(promptNode);
  } else {
    const reviewed = state.transactions.filter(t => t.kind === 'expense' && t.reflection);
    const worthCnt = reviewed.filter(t => t.reflection === 'worth').length;
    const dustCents = reviewed.filter(t => t.reflection === 'dust').reduce((s, t) => s + txCents(t), 0);
    const msg = reviewed.length > 0
      ? `已回看 ${reviewed.length} 笔，其中 ${worthCnt} 笔依然真值（踩雷吃灰 ${formatMoney(dustCents)}）`
      : (waitingUnder7Count > 0
          ? `有 ${waitingUnder7Count} 笔新近消费未满 7 天，满一周后再来轻轻问你`
          : `满 7 天且 ≥${formatMoney(thCents, { trimZeroCents: true })}（或标了「试试看」）的消费都已回看完毕 ✓`);
    refBody.appendChild(
      el('div', { className: 'row-between text-xs text-sub' },
        el('span', null, msg),
        el('button', {
          type: 'button',
          style: 'color:var(--accent-lavender); text-decoration:underline dotted; flex-shrink:0; padding:4px;',
          onClick: () => switchTab('settings')
        }, '改阈值')
      )
    );
  }

  // Monthly Summary & Monthly Tag Bars (STRICTLY SCOPED TO CURRENT MONTH + EXACT INTEGER CENTS!)
  const m = getMetrics();
  const nowMonthPrefix = todayISO.slice(0, 7);
  const monthExpenses = state.transactions.filter(t => t.kind === 'expense' && (t.date || '').startsWith(nowMonthPrefix));
  const monthTotalCents = monthExpenses.reduce((s, t) => s + txCents(t), 0);

  const { skin } = resolveActiveGhostSkin();
  const mGhost = document.getElementById('monthGhostArt');
  clearChildren(mGhost);
  mGhost.appendChild(createGhostSVGElement(skin, 64));

  document.getElementById('monthVerdict').textContent = m.heroSpentCents === m.spentTotalCents
    ? `${m.cycle.title} ${formatMoney(m.heroSpentCents)}，共 ${m.cycleCount} 笔。`
    : `${m.cycle.title} ${formatMoney(m.heroSpentCents)}（本月日常消费 ${formatMoney(m.spentTotalCents)}）。`;
  document.getElementById('monthFixedRatio').textContent = m.fixedTotalCents > 0
    ? `固定刚需计划 ${formatMoney(m.fixedTotalCents)}/月` + (m.capCents > 0 ? ` · 花销上限 ${formatMoney(m.capCents, { trimZeroCents: true })}` : '')
    : (m.capCents > 0 ? `本期花销上限 ${formatMoney(m.capCents, { trimZeroCents: true })}` : '无固定刚需与上限压力，轻松记账');

  const emoBox = document.getElementById('monthEmotionBars');
  clearChildren(emoBox);
  if (monthTotalCents <= 0) {
    emoBox.appendChild(el('div', { className: 'text-xs text-muted', style: 'padding:8px 0;' }, '本月暂无支出记录，记一笔后自动展示标签占比'));
  } else {
    FEELINGS.forEach(fl => {
      const valCents = monthExpenses.filter(t => normalizeFeeling(t.feeling) === fl.id).reduce((s, t) => s + txCents(t), 0);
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
      headline = `偏爱「${topCat}」的清醒记录者`;
      subline = reviewed.length > 0
        ? `${scopeLabel}已记录 ${scopeExpenses.length} 笔消费；你回看了 ${reviewed.length} 笔消费，其中 ${worthCnt} 笔至今依然真值。`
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
        el('div', { className: 'text-xs text-sub' }, `共 ${scopeExpenses.length} 笔真实记录`)
      )
    );
  } else if (storyIdx === 2) {
    const dust = scopeExpenses.filter(t => t.reflection === 'dust').slice(0, 3);
    const dustIds = new Set(dust.map(t => t.id));
    const worth = scopeExpenses
      .filter(t => !dustIds.has(t.id) && (t.reflection === 'worth' || (!t.reflection && normalizeFeeling(t.feeling) === 'happy')))
      .slice(0, 3);

    const buildList = (arr, emptyMsg) => arr.length
      ? arr.map(t => el('div', { className: 'row-between text-xs', style: 'padding:5px 0;' },
          el('span', { className: 'truncate' }, t.merchant + (t.dustReason ? `（${t.dustReason}）` : '')),
          el('span', { className: 'font-medium tabular-nums', style: 'flex-shrink:0;' }, formatMoney(txCents(t)))
        ))
      : [el('div', { className: 'text-xs text-muted', style: 'padding:6px 0;' }, emptyMsg)];

    body.appendChild(
      el('div', { className: 'stack-md' },
        el('div', { className: 'text-sm font-semibold', style: 'text-align:center;' }, '回看 · 依然真值 vs 踩雷吃灰'),
        el('div', { className: 'subtle-row' },
          el('div', { className: 'text-xs font-medium', style: 'color:var(--accent-sage); margin-bottom:4px;' }, '回看依然真值 / 挺值'),
          ...buildList(worth, '暂无标记记录')
        ),
        el('div', { className: 'subtle-row' },
          el('div', { className: 'text-xs font-medium', style: 'color:var(--accent-warm); margin-bottom:4px;' }, '7 天后回看踩雷吃灰'),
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
  const capEl = document.getElementById('setSpendingCapInput');
  const payEl = document.getElementById('setPaydayInput');
  const billEl = document.getElementById('setBillingDayInput');
  const thEl = document.getElementById('setGuardThresholdInput');
  if (capEl) capEl.value = state.spendingCap || 0;
  if (payEl) payEl.value = state.payday;
  if (billEl) billEl.value = state.billingDay || 1;
  if (thEl) thEl.value = state.guardThreshold || 150;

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

  renderAndroidCaptureUI();
}

function updateSettingsBasic() {
  const cP = parseDecimalToCentsStrict(document.getElementById('setSpendingCapInput')?.value || '0', false);
  const p = parseInt(document.getElementById('setPaydayInput')?.value, 10);
  const bd = parseInt(document.getElementById('setBillingDayInput')?.value, 10);
  const gP = parseDecimalToCentsStrict(document.getElementById('setGuardThresholdInput')?.value || '150', false);

  if (commitMutation(s => {
    if (cP.cents !== null && cP.cents >= 0) {
      s.spendingCapCents = cP.cents;
      s.spendingCap = centsToYuan(cP.cents);
      s.budgetConfigured = cP.cents > 0;
    }
    if (p >= 1 && p <= 31) s.payday = p;
    if (bd >= 1 && bd <= 31) s.billingDay = bd;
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
  if (isAndroidBridgeAvailable()) {
    showToast('当前为安卓本机离线版（v9），已包含最新无感抓账引擎 ✓');
    return true;
  }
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
      showToast('已是最新版本（v9）');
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
      showToast('当前已是最新版本（v9）✓');
    }
    return true;
  } catch (err) {
    showToast('当前网络暂无法连接更新源，本机离线版本仍可正常使用 ✓');
    return false;
  }
}

// ==================== ANDROID NATIVE AUTO-CAPTURE BRIDGE (100% LOCAL) ====================
function isAndroidBridgeAvailable() {
  return Boolean(typeof window !== 'undefined' && window.GhostAndroid && typeof window.GhostAndroid.drainCapturedEvents === 'function');
}

function resolveCapturedAccount(ev, targetAccounts) {
  const active = targetAccounts.filter(a => !a.archived);
  const last4 = (ev.cardLast4 || '').replace(/\D/g, '').slice(-4);
  const bankBrand = (ev.bankBrand || '').trim();
  const isCredit = Boolean(ev.isCredit);
  const ch = (ev.channel || '').toLowerCase();

  // 1. Exact card last4 match (+ type check if known)
  if (last4) {
    const byLast4 = active.find(a => a.last4 === last4 && a.type === (isCredit ? 'credit' : 'liquid'))
      || active.find(a => a.last4 === last4);
    if (byLast4) { byLast4.enabled = true; return byLast4; }
  }

  // 2. Bank brand + strict type + non-conflicting last4 match (NEVER mix CMB Credit 8821 with CMB Debit 6618!)
  if (bankBrand) {
    const wantType = isCredit ? 'credit' : 'liquid';
    const byBrand = active.find(a =>
      a.name.includes(bankBrand) &&
      a.type === wantType &&
      (!last4 || !a.last4 || a.last4 === last4)
    );
    if (byBrand) {
      byBrand.enabled = true;
      if (last4 && !byBrand.last4) byBrand.last4 = last4;
      return byBrand;
    }
    // Auto-create bank account cleanly when a distinct bank card arrives (e.g. 招行储蓄卡 6618 / 工行储蓄卡 3321)
    const newAcc = {
      id: `acc_auto_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${bankBrand}${isCredit ? '信用卡' : '储蓄卡'}`,
      last4,
      type: wantType,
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
      bindNote: '',
      verifiedAt: null
    };
    targetAccounts.push(newAcc);
    return newAcc;
  }

  // 3. Channel-based match: Alipay / WeChat / Credit
  if (ch === 'alipay') {
    const ali = active.find(a => a.id === 'acc_alipay' || /支付宝/.test(a.name));
    if (ali) { ali.enabled = true; return ali; }
  }
  if (ch === 'wechat') {
    // If user enabled a credit card bound to WeChat or set credit card as default, honor it!
    const boundCredit = active.find(a => a.enabled && a.type === 'credit' && (/微信/.test(a.bindNote || '') || a.id === state.defaultAccountId));
    if (boundCredit) return boundCredit;
    const wx = active.find(a => a.id === 'acc_wx' || /微信/.test(a.name));
    if (wx) { wx.enabled = true; return wx; }
  }
  if (isCredit) {
    const cr = active.find(a => a.type === 'credit');
    if (cr) { cr.enabled = true; return cr; }
  }

  return active.find(a => a.id === state.defaultAccountId && a.enabled) || active.find(a => a.enabled) || active[0];
}

function cleanAutoMerchant(rawMerchant, channel) {
  let m = String(rawMerchant || '').trim()
    .replace(/^(?:财付通|微信支付|支付宝|网联|银联|云闪付)[-—:：\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!m) {
    if (channel === 'alipay') return '支付宝消费';
    if (channel === 'wechat') return '微信支付';
    return '自动捕获消费';
  }
  return m.length > 24 ? m.slice(0, 24) + '…' : m;
}

function parseLocalStampMs(dateStr) {
  const s = String(dateStr || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return Date.now();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime();
}

function ingestCapturedPaymentEvents(events, silent = false) {
  if (!Array.isArray(events) || events.length === 0) return { added: 0, merged: 0, transfers: 0 };
  if (isDemoMode) return { added: 0, merged: 0, transfers: 0 };

  let added = 0;
  let merged = 0;
  let transfers = 0;
  const createdIds = [];

  // Sort chronologically so outgoing bank notification precedes incoming pair naturally
  const sorted = [...events].sort((a, b) => Number(a.timestampMs || 0) - Number(b.timestampMs || 0));

  const ok = commitMutation(s => {
    const pad = n => String(n).padStart(2, '0');
    const fmtTs = (ms) => {
      const d = new Date(Number(ms) || Date.now());
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    for (const ev of sorted) {
      if (!ev || typeof ev !== 'object') continue;
      const amountCents = Number.isSafeInteger(ev.amountCents) ? ev.amountCents : toCents(ev.amount, 0);
      if (!amountCents || amountCents <= 0) continue;

      const capKey = String(ev.captureKey || `${ev.channel || 'auto'}_${amountCents}_${Math.floor((Number(ev.timestampMs) || Date.now()) / 60000)}`);
      if (s.transactions.some(t => t.captureKey === capKey)) continue;

      const tsMs = Number(ev.timestampMs) || Date.now();
      const dateStr = ev.dateStr || fmtTs(tsMs);
      const direction = (ev.direction || 'out').toLowerCase();
      const channel = (ev.channel || 'unknown').toLowerCase();
      const acc = resolveCapturedAccount(ev, s.accounts);
      const cleanedMerchant = cleanAutoMerchant(ev.merchant, channel);
      const fullHintText = `${ev.rawTitle || ''} ${ev.rawText || ''} ${cleanedMerchant}`;

      // CASE A: Incoming bank transfer -> pair with recent outgoing bank transfer on a DIFFERENT own account (e.g. 招行 -> 工行 房租中转!)
      if (direction === 'in') {
        const pairWindowMs = 20 * 60 * 1000;
        const matchOut = s.transactions.find(t => {
          if (t.kind !== 'expense' || txCents(t) !== amountCents) return false;
          if (!acc || t.accountId === acc.id) return false;
          const tMs = t.captureTsMs || parseLocalStampMs(t.date);
          return Math.abs(tsMs - tMs) <= pairWindowMs;
        });
        if (matchOut) {
          const fromAcc = s.accounts.find(a => a.id === matchOut.accountId);
          matchOut.kind = 'transfer';
          matchOut.fromAccountId = matchOut.accountId;
          matchOut.toAccountId = acc.id;
          delete matchOut.accountId;
          matchOut.merchant = `${fromAcc ? fromAcc.name : '转出'} → ${acc.name}`;
          matchOut.capturePairedKey = capKey;
          transfers++;
          // Replace the intermediate outgoing log entry so user never thinks it was counted twice!
          const prevIdx = s.recentAutoCaptures.findIndex(x => x.txId === matchOut.id);
          const entry = {
            txId: matchOut.id,
            time: dateStr,
            summary: `本人互转：${matchOut.merchant} ${formatMoney(amountCents)}（不计消费）`
          };
          if (prevIdx >= 0) s.recentAutoCaptures[prevIdx] = entry;
          else s.recentAutoCaptures.unshift(entry);
          continue;
        }
        // Pure income (salary/refund) without outgoing own-bank pair: skip auto-adding as expense
        continue;
      }

      // CASE B: Real-time 5-minute cross-channel merge (e.g. 微信支付绑信用卡 -> 微信通知 + 银行信用卡通知同时到达!)
      const mergeWindowMs = 5 * 60 * 1000;
      const isPayPlatform = channel === 'wechat' || channel === 'alipay';
      const isBankLike = channel === 'bank' || channel === 'bank_credit' || channel === 'sms';

      const dupNear = s.transactions.find(t => {
        if (t.kind !== 'expense' || txCents(t) !== amountCents) return false;
        const tMs = t.captureTsMs || parseLocalStampMs(t.date);
        if (Math.abs(tsMs - tMs) > mergeWindowMs) return false;
        const prevCh = (t.captureChannel || '').toLowerCase();
        // Same exact channel + same merchant within 90s = OS notification re-post duplicate
        if (prevCh === channel && Math.abs(tsMs - tMs) <= 90 * 1000) return true;
        // Cross-channel: WeChat/Alipay + Bank/Credit/SMS within 5 minutes = same single payment!
        const prevIsPlat = prevCh === 'wechat' || prevCh === 'alipay';
        const prevIsBank = prevCh === 'bank' || prevCh === 'bank_credit' || prevCh === 'sms';
        if ((isPayPlatform && prevIsBank) || (isBankLike && prevIsPlat)) return true;
        return false;
      });

      if (dupNear) {
        // Merge: keep richer merchant name & bind to actual credit/bank card if newly identified!
        const genericRe = /^(微信支付|支付宝消费|自动捕获消费|快捷支付|财付通|银行卡消费)$/;
        if (genericRe.test(dupNear.merchant) && !genericRe.test(cleanedMerchant)) {
          dupNear.merchant = cleanedMerchant;
          dupNear.category = classifyMerchant(fullHintText, cleanedMerchant);
        }
        if (isBankLike && acc && (acc.type === 'credit' || acc.last4)) {
          dupNear.accountId = acc.id;
        }
        merged++;
        const mergedAcc = s.accounts.find(a => a.id === dupNear.accountId);
        const prevIdx = s.recentAutoCaptures.findIndex(x => x.txId === dupNear.id);
        const entry = {
          txId: dupNear.id,
          time: dateStr,
          summary: `${dupNear.merchant} ${formatMoney(amountCents)}（${mergedAcc ? mergedAcc.name : '已合并去重'}）`
        };
        if (prevIdx >= 0) s.recentAutoCaptures[prevIdx] = entry;
        else s.recentAutoCaptures.unshift(entry);
        continue;
      }

      // CASE C: Explicit credit card repayment detected from bank/app notification
      if (/信用卡还款|还信用卡|还款成功/.test(fullHintText)) {
        const creditAcc = s.accounts.find(a => a.type === 'credit' && !a.archived && a.enabled);
        if (creditAcc && acc && acc.id !== creditAcc.id && acc.type === 'liquid') {
          const trId = `tr_auto_${tsMs}_${Math.random().toString(36).slice(2, 5)}`;
          s.transactions.unshift({
            id: trId,
            kind: 'transfer',
            source: 'auto',
            captureKey: capKey,
            captureChannel: channel,
            captureTsMs: tsMs,
            date: dateStr,
            createdAtAfterReconcile: getNowLocalISO(),
            merchant: `还${creditAcc.name}`,
            amount: centsToYuan(amountCents),
            amountCents,
            fromAccountId: acc.id,
            toAccountId: creditAcc.id
          });
          createdIds.push(trId);
          transfers++;
          s.recentAutoCaptures.unshift({
            txId: trId,
            time: dateStr,
            summary: `信用卡还款 ${formatMoney(amountCents)}（不计消费）`
          });
          continue;
        }
      }

      // CASE D: Standard real expense — auto-apply learned recurring habit if blind notice matches!
      const genericBlindRe = /^(微信支付|支付宝消费|自动捕获消费|快捷支付|财付通|银行卡消费|招行消费|工行消费|建行消费|中行消费|农行消费|交行消费|银行动账消费)$/;
      const isBlindNotice = Boolean(ev.needsClaim) || genericBlindRe.test(cleanedMerchant);
      const autoHabit = isBlindNotice && !ev.isSelfTest
        ? findSmartClaimPattern(amountCents, dateStr, s.learnedRules.claimPatterns)
        : null;

      let finalMerchant = cleanedMerchant;
      let category = classifyMerchant(fullHintText, cleanedMerchant);
      let isEssential = /停车|泊车|车场|地铁|乘车码|公交|高速|ETC|房租|房贷|水电|燃气|物业/.test(fullHintText)
        || s.learnedRules.essentialMerchants.some(kw => fullHintText.includes(kw));
      let feeling = isEssential ? 'essential' : 'neutral';
      let needsClaim = isBlindNotice;

      if (autoHabit && autoHabit.autoApply) {
        finalMerchant = autoHabit.merchant;
        category = normalizeCategory(autoHabit.category);
        feeling = normalizeFeeling(autoHabit.feeling);
        needsClaim = false;
        autoHabit.count = (autoHabit.count || 1) + 1;
      }

      const txId = `t_auto_${tsMs}_${Math.random().toString(36).slice(2, 5)}`;
      s.transactions.unshift({
        id: txId,
        kind: 'expense',
        source: 'auto',
        captureKey: capKey,
        captureChannel: channel,
        captureTsMs: tsMs,
        date: dateStr,
        createdAtAfterReconcile: getNowLocalISO(),
        merchant: finalMerchant,
        amount: centsToYuan(amountCents),
        amountCents,
        category,
        accountId: acc ? acc.id : s.defaultAccountId,
        feeling,
        needsClaim,
        isSelfTest: Boolean(ev.isSelfTest),
        reflection: null
      });
      if (needsClaim) claimCardSnoozed = false;
      createdIds.push(txId);
      added++;
      s.recentAutoCaptures.unshift({
        txId,
        time: dateStr,
        summary: `${finalMerchant} ${formatMoney(amountCents)}（${acc ? acc.name : '默认'}${autoHabit && autoHabit.autoApply ? ' · 按习惯自动认领' : (needsClaim ? ' · 待认领' : '')}）`
      });
    }

    if (s.recentAutoCaptures.length > 25) s.recentAutoCaptures = s.recentAutoCaptures.slice(0, 25);
    s.transactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  });

  if (!ok) return { added: 0, merged: 0, transfers: 0 };

  if (added > 0 || merged > 0 || transfers > 0) {
    renderAll();
    if (!silent) {
      const parts = [];
      if (added > 0) parts.push(`已记下 ${added} 笔`);
      if (transfers > 0) parts.push(`${transfers} 笔互转`);
      if (merged > 0 && added === 0) parts.push(`已合并 ${merged} 笔重复提醒`);
      showToast(
        `⚡ ${parts.join(' · ')}`,
        createdIds.length > 0 ? '撤销' : null,
        createdIds.length > 0 ? () => undoTransactionsByIds(createdIds) : null
      );
    }
  }
  return { added, merged, transfers };
}

function syncAndroidCaptureQueue(silentWhenEmpty = true) {
  if (!isAndroidBridgeAvailable()) return { added: 0, merged: 0, transfers: 0 };
  try {
    try { window.GhostAndroid.scanActiveStatusBarNow?.(); } catch (e) {}
    const raw = window.GhostAndroid.drainCapturedEvents();
    const list = raw ? JSON.parse(raw) : [];
    const res = ingestCapturedPaymentEvents(list, false);
    renderAndroidCaptureUI();
    if (!silentWhenEmpty && res.added === 0 && res.merged === 0 && res.transfers === 0) {
      showToast('当前没有待处理的支付通知');
    }
    return res;
  } catch (err) {
    if (!silentWhenEmpty) showToast('读取本机通知记录失败');
    return { added: 0, merged: 0, transfers: 0 };
  }
}

function friendlyPkgName(pkg) {
  const p = String(pkg || '').toLowerCase();
  if (p === 'self_test') return '本机自测';
  if (p === 'com.tencent.mm') return '微信';
  if (p === 'com.eg.android.alipaygphone') return '支付宝';
  if (p === 'cmb.pb') return '招商银行';
  if (p.includes('cmbchina.ccd')) return '掌上生活';
  if (p.startsWith('com.icbc')) return '工商银行';
  if (p.includes('mms') || p.includes('sms') || p.includes('messaging')) return '系统短信';
  if (p.includes('unionpay')) return '云闪付';
  return pkg || '未知应用';
}

function renderAndroidDiagnostics() {
  const panel = document.getElementById('androidDiagPanel');
  const statusEl = document.getElementById('androidDiagStatus');
  const listEl = document.getElementById('androidDiagList');
  if (!panel || !statusEl || !listEl || !isAndroidBridgeAvailable()) return;

  let enabled = false;
  let liveBound = false;
  let activeScanRet = -1;
  let diag = { connected: false, liveBound: false, rawCallbacks: 0, totalSeen: 0, activeSnapshot: [], entries: [] };
  try { enabled = Boolean(window.GhostAndroid.isNotificationListenerEnabled()); } catch (e) {}
  try {
    if (typeof window.GhostAndroid.scanActiveStatusBarNow === 'function') {
      activeScanRet = Number(window.GhostAndroid.scanActiveStatusBarNow());
    }
  } catch (e) {}
  try {
    if (typeof window.GhostAndroid.getCaptureDiagnosticsJson === 'function') {
      const raw = window.GhostAndroid.getCaptureDiagnosticsJson();
      if (raw) diag = JSON.parse(raw);
    }
    if (typeof diag.liveBound === 'boolean') {
      liveBound = diag.liveBound;
    } else if (typeof window.GhostAndroid.isListenerConnected === 'function') {
      liveBound = Boolean(window.GhostAndroid.isListenerConnected());
    } else {
      liveBound = Boolean(diag.connected);
    }
  } catch (e) {}

  const activeList = Array.isArray(diag.activeSnapshot) ? diag.activeSnapshot : [];
  const entries = Array.isArray(diag.entries) ? diag.entries : [];
  const rawCallbacks = Number(diag.rawCallbacks || 0);
  const totalSeen = Number(diag.totalSeen || 0);

  const lines = [
    `1. 系统通知权限：${enabled ? '已开启 ✓' : '未开启（请先开启，若开关置灰请先点「打开应用详情」允许受限设置）'}`,
    `2. 后台监听服务：${liveBound ? '正在运行 ✓' : (enabled ? '暂未连上系统（请点上方「重新连接服务」，或去通知使用权里关掉再重开）' : '未启动')}`,
    `3. 监听管道统计：收到系统回调 ${rawCallbacks} 次 · 状态栏可读 ${activeList.length} 条 · 支付类 ${totalSeen} 条`
  ];
  clearChildren(statusEl);
  lines.forEach(l => statusEl.appendChild(el('div', null, l)));

  clearChildren(listEl);

  const hasRedacted = activeList.some(it => it && it.redacted) ||
    entries.some(it => it && String(it.reason || '').includes('敏感通知'));
  if (hasRedacted) {
    listEl.appendChild(
      el('div', {
        className: 'diag-item',
        style: 'border-color:var(--accent-amber); background-color:var(--accent-amber-soft);'
      },
      el('div', { className: 'text-2xs font-semibold', style: 'color:var(--accent-amber);' }, '⚠️ 检测到安卓 15 / ColorOS 隐藏了通知正文'),
      el('div', { className: 'text-2xs text-sub', style: 'line-height:1.55;' },
        '系统把含 4 位卡号或银行消费的通知判成了「敏感通知」，对外屏蔽了具体金额。请检查：手机「设置 → 通知与控制中心」里是否开启了隐藏敏感通知，以及招行/微信 App 是否允许通知显示详情。'
      )
      )
    );
  }

  if (entries.length === 0) {
    listEl.appendChild(
      el('div', { className: 'text-2xs text-muted', style: 'padding:4px 2px; line-height:1.55;' },
        enabled
          ? (liveBound
            ? '暂未捕获到支付/银行记账通知。点上方「5 秒后发测试通知」可立即验证链路是否畅通。'
            : '服务尚未绑定成功，请先点上方「重新连接服务」或重启一次 App。')
          : '开启通知权限后，这里会实时显示手机收到了哪些通知、以及为什么记下或被过滤。'
      )
    );
  } else {
    entries.slice(0, 8).forEach(item => {
      const d = item.ts ? new Date(item.ts) : null;
      const pad = n => String(n).padStart(2, '0');
      const timeStr = d ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
      const badgeCls = item.status === 'captured' ? 'ok' : (item.status === 'duplicate' ? 'muted' : 'warn');
      const badgeTxt = item.status === 'captured' ? '已记下' : (item.status === 'duplicate' ? '已去重' : '未入账');
      const preview = [item.title, item.text].filter(Boolean).join(' · ').slice(0, 80);

      listEl.appendChild(
        el('div', { className: 'diag-item' },
          el('div', { className: 'row-between', style: 'gap:6px;' },
            el('span', { className: 'text-2xs font-semibold text-sub' }, `${friendlyPkgName(item.pkg)} ${timeStr}`),
            el('span', { className: `diag-badge ${badgeCls}` }, badgeTxt)
          ),
          preview ? el('div', { className: 'text-2xs text-muted', style: 'word-break:break-all;' }, preview) : null,
          el('div', { className: 'text-2xs', style: `color:${item.status === 'captured' ? 'var(--accent-sage)' : 'var(--accent-amber)'};` }, item.reason || '')
        )
      );
    });
  }

  // Live Status-Bar X-Ray Snapshot (purely local, reveals exact pkg + text delivered by ColorOS)
  if (enabled) {
    listEl.appendChild(
      el('div', { className: 'text-2xs font-semibold text-sub', style: 'margin-top:6px; padding-top:6px; border-top:1px dashed var(--border-hairline);' },
        `状态栏实时扫描（${activeList.length} 条 · 纯本机）`
      )
    );
    if (activeList.length === 0) {
      listEl.appendChild(
        el('div', { className: 'text-2xs text-muted', style: 'padding:2px; line-height:1.55;' },
          activeScanRet < 0
            ? '监听服务当前未挂载，无法读取状态栏（请点上方「重新连接服务」）。'
            : '系统当前返回 0 条可读通知。若状态栏顶部明明有银行图标，说明 ColorOS 拦截了通知读取，请检查「通知使用权」或系统隐私保护设置。'
        )
      );
    } else {
      activeList.slice(0, 8).forEach(it => {
        const friendly = friendlyPkgName(it.pkg);
        const label = friendly === it.pkg ? it.pkg : `${friendly} (${it.pkg})`;
        const bodyTxt = [it.title, it.text].filter(Boolean).join(' · ').slice(0, 85) || '（系统未传回正文）';
        listEl.appendChild(
          el('div', { className: 'diag-item', style: 'padding:6px 8px;' },
            el('div', { className: 'row-between', style: 'gap:6px;' },
              el('span', { className: 'text-2xs font-medium text-sub', style: 'word-break:break-all;' }, label),
              it.redacted ? el('span', { className: 'diag-badge warn' }, '正文被隐藏') : null
            ),
            el('div', { className: 'text-2xs text-muted', style: 'word-break:break-all;' }, bodyTxt)
          )
        );
      });
    }
  }
}

function renderAndroidCaptureUI() {
  const hasAndroid = isAndroidBridgeAvailable();
  const homePill = document.getElementById('androidCapturePill');
  const billsCard = document.getElementById('androidAutoCaptureCard');
  const settingsCard = document.getElementById('settingsAndroidCard');

  if (!hasAndroid) {
    homePill?.classList.add('hidden');
    billsCard?.classList.add('hidden');
    settingsCard?.classList.add('hidden');
    return;
  }

  let enabled = false;
  let connected = true;
  try { enabled = Boolean(window.GhostAndroid.isNotificationListenerEnabled()); } catch (e) {}
  try {
    if (typeof window.GhostAndroid.isListenerConnected === 'function') {
      connected = Boolean(window.GhostAndroid.isListenerConnected());
    }
  } catch (e) {}

  if (homePill) {
    homePill.classList.remove('hidden');
    homePill.classList.toggle('warn', !enabled || !connected);
    const pillTxt = document.getElementById('androidCapturePillText');
    if (pillTxt) {
      const todayISO = getTodayISO();
      const todayAuto = state.transactions.filter(t => t.source === 'auto' && (t.date || '').startsWith(todayISO)).length;
      if (!enabled) {
        pillTxt.textContent = '开抓账';
      } else if (!connected) {
        pillTxt.textContent = '待连接';
      } else {
        pillTxt.textContent = todayAuto > 0 ? `今日 ${todayAuto} 笔` : '抓账中';
      }
    }
  }

  if (billsCard) {
    billsCard.classList.remove('hidden');
    const badge = document.getElementById('androidPermBadge');
    const permBtn = document.getElementById('openAndroidPermBtn');
    const rebindBtn = document.getElementById('rebindAndroidBtn');

    if (badge) {
      if (!enabled) {
        badge.textContent = '未开启';
        badge.style.backgroundColor = 'var(--accent-amber-soft)';
        badge.style.color = 'var(--accent-amber)';
      } else if (!connected) {
        badge.textContent = '待连接';
        badge.style.backgroundColor = 'var(--accent-amber-soft)';
        badge.style.color = 'var(--accent-amber)';
      } else {
        badge.textContent = '已连接 ✓';
        badge.style.backgroundColor = 'var(--accent-sage-soft)';
        badge.style.color = 'var(--accent-sage)';
      }
    }

    if (permBtn) {
      if (!enabled) {
        permBtn.textContent = '去开启通知权限';
        permBtn.className = 'btn-sage btn-tactile';
        permBtn.style.cssText = 'padding:8px 14px; font-size:12px;';
      } else {
        permBtn.textContent = '通知权限设置';
        permBtn.className = 'pill-btn btn-tactile';
        permBtn.style.cssText = 'background-color:var(--bg-subtle); color:var(--text-main);';
      }
    }

    if (rebindBtn) {
      rebindBtn.classList.toggle('hidden', !(enabled && !connected));
    }

    const logWrap = document.getElementById('androidRecentLogWrap');
    const logSummary = document.getElementById('androidRecentLogSummary');
    const logList = document.getElementById('androidRecentLogList');
    if (logWrap && logList) {
      clearChildren(logList);
      const logs = state.recentAutoCaptures || [];
      if (logs.length > 0) {
        logWrap.classList.remove('hidden');
        if (logSummary) logSummary.textContent = `最近自动记下 ${logs.length} 笔`;
        logs.slice(0, 6).forEach(lg => {
          logList.appendChild(
            el('div', { className: 'row-between text-2xs', style: 'padding:5px 2px; border-bottom:1px solid var(--border-hairline); gap:8px;' },
              el('span', { style: 'min-width:0; word-break:break-word;' }, lg.summary),
              el('span', { className: 'text-muted tabular-nums', style: 'flex-shrink:0;' }, (lg.time || '').slice(5))
            )
          );
        });
      } else {
        logWrap.classList.add('hidden');
      }
    }

    const diagPanel = document.getElementById('androidDiagPanel');
    if (diagPanel && !diagPanel.classList.contains('hidden')) {
      renderAndroidDiagnostics();
    }

    // Sync evening claim reminder toggle & hour selector
    const evBtn = document.getElementById('eveningReminderToggleBtn');
    const evSel = document.getElementById('eveningReminderHourSelect');
    if (evSel) evSel.value = String(state.eveningReminderHour || 21);
    if (evBtn) {
      const on = Boolean(state.eveningReminderEnabled);
      evBtn.textContent = on ? '已开启 ✓' : '已关闭';
      evBtn.style.backgroundColor = on ? 'var(--accent-sage-soft)' : 'var(--bg-subtle)';
      evBtn.style.color = on ? 'var(--accent-sage)' : 'var(--text-muted)';
      evBtn.style.borderColor = 'transparent';
    }
  }

  if (settingsCard) {
    settingsCard.classList.remove('hidden');
    const st = document.getElementById('settingsAndroidStatus');
    if (st) {
      st.textContent = !enabled ? '未开启通知权限' : (connected ? '已连接运行中 ✓' : '权限已开，待连接');
      st.style.color = enabled && connected ? 'var(--accent-sage)' : 'var(--accent-amber)';
    }
  }
  renderAndroidAutoBackupUI();
}

let silentAutoBackupTimer = null;

function getAndroidAutoBackupConfig() {
  if (!isAndroidBridgeAvailable() || typeof window.GhostAndroid.getAutoBackupConfigJson !== 'function') {
    return { supported: false, configured: false, folderName: '', lastBackupAtMs: 0, lastFileName: '' };
  }
  try {
    const raw = window.GhostAndroid.getAutoBackupConfigJson();
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      supported: true,
      configured: Boolean(parsed.configured),
      folderName: String(parsed.folderName || ''),
      lastBackupAtMs: Number(parsed.lastBackupAtMs || 0),
      lastFileName: String(parsed.lastFileName || '')
    };
  } catch (e) {
    return { supported: true, configured: false, folderName: '', lastBackupAtMs: 0, lastFileName: '' };
  }
}

function renderAndroidAutoBackupUI() {
  const box = document.getElementById('androidAutoBackupBox');
  if (!box) return;
  const cfg = getAndroidAutoBackupConfig();
  if (!cfg.supported) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const badge = document.getElementById('androidAutoBackupBadge');
  const info = document.getElementById('androidAutoBackupInfo');
  const pickBtn = document.getElementById('pickAutoBackupFolderBtn');
  const nowBtn = document.getElementById('runAutoBackupNowBtn');
  const clearBtn = document.getElementById('clearAutoBackupFolderBtn');

  if (cfg.configured) {
    if (badge) {
      badge.textContent = '已开启 ✓';
      badge.style.backgroundColor = 'var(--accent-sage-soft)';
      badge.style.color = 'var(--accent-sage)';
    }
    let timeText = '尚未写入';
    if (cfg.lastBackupAtMs > 0) {
      const d = new Date(cfg.lastBackupAtMs);
      const pad = n => String(n).padStart(2, '0');
      timeText = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    if (info) {
      info.textContent = `备份目录：${cfg.folderName || '已选文件夹'} · 最近自动备份：${timeText}（生成 ghost-ledger-auto-latest.json + 月度副本，零联网）`;
    }
    if (pickBtn) pickBtn.textContent = '更换文件夹';
    nowBtn?.classList.remove('hidden');
    clearBtn?.classList.remove('hidden');
  } else {
    if (badge) {
      badge.textContent = '未开启';
      badge.style.backgroundColor = 'var(--accent-amber-soft)';
      badge.style.color = 'var(--accent-amber)';
    }
    if (info) {
      info.textContent = '授权一次手机文件夹后，记账时自动把最新备份写入手机目录（依然零联网），卸载、清缓存或换机都能一键找回。';
    }
    if (pickBtn) pickBtn.textContent = '选择本机备份文件夹';
    nowBtn?.classList.add('hidden');
    clearBtn?.classList.add('hidden');
  }
}

function runAndroidAutoBackup(manual = false) {
  if (isDemoMode) {
    if (manual) showToast('示例模式下不覆盖你的真实备份文件夹');
    return false;
  }
  const cfg = getAndroidAutoBackupConfig();
  if (!cfg.supported || !cfg.configured) {
    if (manual) showToast('请先选择一个本机备份文件夹');
    return false;
  }
  try {
    const payload = structuredClone(state);
    payload.exportedAt = getNowLocalISO();
    payload.schemaVersion = SCHEMA_VERSION;
    const periodTag = getTodayISO().slice(0, 7); // YYYY-MM monthly rolling snapshot
    const rawRes = window.GhostAndroid.writeAutoBackupToFolder(JSON.stringify(payload, null, 2), periodTag);
    const res = rawRes ? JSON.parse(rawRes) : { ok: false };
    renderAndroidAutoBackupUI();
    if (manual) {
      showToast(res.ok ? `已自动备份到 ${cfg.folderName || '本机文件夹'} ✓` : `自动备份失败：${res.error || '请重新授权文件夹'}`);
    }
    return Boolean(res.ok);
  } catch (e) {
    if (manual) showToast('写入备份文件夹失败，请重新选择文件夹');
    return false;
  }
}

function scheduleSilentAndroidAutoBackup(forceCheck = false) {
  if (isDemoMode || !isAndroidBridgeAvailable()) return;
  if (typeof window.GhostAndroid.writeAutoBackupToFolder !== 'function') return;
  if (silentAutoBackupTimer) clearTimeout(silentAutoBackupTimer);
  silentAutoBackupTimer = setTimeout(() => {
    silentAutoBackupTimer = null;
    if (isDemoMode) return;
    const cfg = getAndroidAutoBackupConfig();
    if (!cfg.supported || !cfg.configured) return;
    const elapsedMs = Date.now() - (cfg.lastBackupAtMs || 0);
    // Write silently at least every 12 hours when actively used (or immediately if never written yet)
    if (forceCheck || cfg.lastBackupAtMs <= 0 || elapsedMs >= 12 * 3600 * 1000) {
      runAndroidAutoBackup(false);
    }
  }, 1800);
}

window.__ghostOnAutoBackupFolderPicked = function (ok) {
  renderAndroidAutoBackupUI();
  if (ok) {
    runAndroidAutoBackup(true);
  } else {
    showToast('备份文件夹授权未完成，请重试');
  }
};

// Exposed hook called by Android MainActivity when new payment notification arrives or app resumes
window.__ghostOnAndroidCaptured = function (silentWhenEmpty = true) {
  syncAndroidCaptureQueue(Boolean(silentWhenEmpty));
};

// Exposed hook called by Android system Back gesture: close modal/sheet first, else return to Home tab
window.__ghostHandleBack = function () {
  const modal = document.getElementById('modalOverlay');
  if (modal && !modal.classList.contains('hidden')) {
    closeModal();
    return true;
  }
  const sheet = document.getElementById('floatingInputBar');
  if (sheet && !sheet.classList.contains('hidden')) {
    closeQuickEntrySheet();
    return true;
  }
  if (currentTab && currentTab !== 'home') {
    switchTab('home');
    return true;
  }
  return false;
};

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
  on('settingsNavBtn', 'click', () => switchTab(currentTab === 'settings' ? 'home' : 'settings'));
  on('themeToggleBtn', 'click', toggleTheme);

  // Floating "+ 记一笔" FAB & Quick Entry Bottom Sheet
  on('openQuickEntryFab', 'click', openQuickEntrySheet);
  on('closeQuickEntryBtn', 'click', closeQuickEntrySheet);
  on('floatingInputBar', 'click', (e) => {
    if (e.target === document.getElementById('floatingInputBar')) closeQuickEntrySheet();
  });

  // Home
  on('pokeGhostBtn', 'click', pokeGhost);
  on('wardrobeBtn', 'click', openGhostWardrobeModal);
  on('androidCapturePill', 'click', () => switchTab('bills'));
  document.querySelectorAll('.cycle-pill[data-cycle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-cycle');
      if (commitMutation(s => { s.cycleMode = mode; })) renderAll();
    });
  });
  on('homeFixedToggleBtn', 'click', () => {
    if (commitMutation(s => { s.includeFixedInHero = !s.includeFixedInHero; })) renderHome();
  });
  on('openPlanHeroBtn', 'click', openPlanModal);
  on('openPlanMiniBtn', 'click', openPlanModal);
  on('latestTxCardBtn', 'click', () => switchTab('ledger'));

  // Quick Entry Bar (3 large tap-to-select feeling pills + IME isComposing guard!)
  on('voiceBtn', 'click', toggleVoiceInput);
  document.querySelectorAll('.feeling-pill[data-feeling]').forEach(btn => {
    btn.addEventListener('click', () => selectDraftFeeling(btn.getAttribute('data-feeling')));
  });
  on('quickInput', 'input', () => {
    draftAmountOverrideCents = null;
    previewQuickParse();
  });
  on('quickInput', 'keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      handleQuickSubmit();
    } else if (e.key === 'Escape') {
      closeQuickEntrySheet();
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

  // Bills Workbench & Android Auto-Capture Buttons
  on('openAndroidPermBtn', 'click', () => { try { window.GhostAndroid?.openNotificationListenerSettings(); } catch (e) {} });
  on('openAndroidAppDetailsBtn', 'click', () => { try { window.GhostAndroid?.openAppDetailsSettings?.(); } catch (e) {} });
  on('openAndroidBatteryBtn', 'click', () => { try { window.GhostAndroid?.openBatteryOptimizationSettings(); } catch (e) {} });
  on('rebindAndroidBtn', 'click', () => {
    try {
      window.GhostAndroid?.requestListenerRebind?.();
      showToast('已向系统发起重连，请稍候 2 秒再刷新自检');
      setTimeout(() => { renderAndroidCaptureUI(); renderAndroidDiagnostics(); }, 1500);
    } catch (e) {}
  });
  on('openAndroidDiagBtn', 'click', () => {
    const p = document.getElementById('androidDiagPanel');
    if (!p) return;
    const willShow = p.classList.contains('hidden');
    p.classList.toggle('hidden', !willShow);
    if (willShow) renderAndroidDiagnostics();
  });
  on('refreshAndroidDiagBtn', 'click', () => {
    syncAndroidCaptureQueue(true);
    renderAndroidDiagnostics();
    showToast('已刷新自检状态');
  });
  on('clearAndroidDiagBtn', 'click', () => {
    try { window.GhostAndroid?.clearCaptureDiagnostics?.(); } catch (e) {}
    renderAndroidDiagnostics();
  });
  on('runAndroidSelfTestBtn', 'click', () => {
    try {
      const ok = window.GhostAndroid?.scheduleSelfTestNotification?.(5);
      showToast(ok === false
        ? '请先允许幽灵记发送本机通知，再点一次测试'
        : '5 秒后手机将弹出一条招行测试通知，现在可切回桌面测后台！');
    } catch (e) {
      showToast('当前环境不支持原生自测通知');
    }
  });
  on('eveningReminderToggleBtn', 'click', () => {
    const nextEnabled = !state.eveningReminderEnabled;
    const hour = state.eveningReminderHour || 21;
    if (commitMutation(s => { s.eveningReminderEnabled = nextEnabled; })) {
      try { window.GhostAndroid?.setEveningReminderConfig?.(nextEnabled, hour); } catch (e) {}
      renderAndroidCaptureUI();
      showToast(nextEnabled ? `已开启每晚 ${hour}:00 认领轻提醒（仅待认领时提醒）` : '已关闭晚间认领提醒');
    }
  });
  on('eveningReminderHourSelect', 'change', (e) => {
    const hour = Number(e.target.value) || 21;
    if (commitMutation(s => { s.eveningReminderHour = hour; })) {
      try { window.GhostAndroid?.setEveningReminderConfig?.(Boolean(state.eveningReminderEnabled), hour); } catch (e) {}
      renderAndroidCaptureUI();
      showToast(`晚间认领提醒已调整为 ${hour}:00`);
    }
  });
  on('settingsAndroidPermBtn', 'click', () => { try { window.GhostAndroid?.openNotificationListenerSettings(); } catch (e) {} });
  on('settingsAndroidBatteryBtn', 'click', () => { try { window.GhostAndroid?.openBatteryOptimizationSettings(); } catch (e) {} });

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
  ['setSpendingCapInput', 'setPaydayInput', 'setBillingDayInput', 'setGuardThresholdInput'].forEach(id => {
    on(id, 'change', updateSettingsBasic);
  });
  on('addAccountBtn', 'click', addAccountFromSettings);
  on('addFixedBtn', 'click', addFixedFromSettings);
  on('pickAutoBackupFolderBtn', 'click', () => {
    try { window.GhostAndroid?.pickAutoBackupFolder?.(); } catch (e) {}
  });
  on('runAutoBackupNowBtn', 'click', () => runAndroidAutoBackup(true));
  on('clearAutoBackupFolderBtn', 'click', () => {
    try { window.GhostAndroid?.clearAutoBackupFolder?.(); } catch (e) {}
    renderAndroidAutoBackupUI();
    showToast('已取消绑定自动备份文件夹（已备份的文件仍安全留在手机里）');
  });
  on('exportBackupBtn', 'click', exportBackupJSON);
  on('exportEncryptedBackupBtn', 'click', exportEncryptedBackupJSON);
  on('importBackupTriggerBtn', 'click', () => {
    if (isAndroidBridgeAvailable() && typeof window.GhostAndroid.pickAndReadBackupFile === 'function') {
      try { window.GhostAndroid.pickAndReadBackupFile(); return; } catch (e) {}
    }
    document.getElementById('backupImportInput')?.click();
  });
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

  // Sync Android auto-capture queue silently whenever returning to foreground
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isAndroidBridgeAvailable()) {
      syncAndroidCaptureQueue(true);
    }
  });
}

// Safe Service Worker registration & non-disruptive update lifecycle
function initServiceWorker() {
  if (isAndroidBridgeAvailable()) return;
  if (!('serviceWorker' in navigator)) return;
  let swInitialized = Boolean(navigator.serviceWorker.controller);
  let swReloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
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
if (isAndroidBridgeAvailable()) {
  setTimeout(() => syncAndroidCaptureQueue(true), 350);
  setTimeout(() => scheduleSilentAndroidAutoBackup(false), 2500);
}
