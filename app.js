// GhostLedger PWA — Local-First Personal Expense & Multi-Channel Bill App
const STORAGE_KEY = 'ghost_ledger_pwa_v1_state';

const FEELINGS = [
  { id: 'neutral',   label: '客观记录',   color: 'var(--text-sub)',        bg: 'var(--bg-subtle)' },
  { id: 'essential', label: '日常刚需',   color: 'var(--accent-lavender)', bg: 'var(--accent-lavender-soft)' },
  { id: 'happy',     label: '买到快乐',   color: 'var(--accent-sage)',     bg: 'var(--accent-sage-soft)' },
  { id: 'treat',     label: '哄自己开心', color: 'var(--accent-amber)',    bg: 'var(--accent-amber-soft)' }
];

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

// Clean real-use initial state (NO fake card numbers, NO fake transactions!)
function createFreshState() {
  return {
    onboarded: false,
    theme: 'light',
    ghostOverride: 'auto',
    baselineIncome: 12000,
    savingsGoal: 2000,
    payday: 15,
    guardThreshold: 150,
    defaultAccountId: 'acc_wx',
    accounts: [
      { id: 'acc_wx',     name: '微信支付', last4: '', type: 'liquid', enabled: true,  initialBalance: 0, verifiedAt: null },
      { id: 'acc_alipay', name: '支付宝',   last4: '', type: 'liquid', enabled: true,  initialBalance: 0, verifiedAt: null },
      { id: 'acc_debit',  name: '储蓄卡',   last4: '', type: 'liquid', enabled: true,  initialBalance: 0, verifiedAt: null },
      { id: 'acc_credit', name: '信用卡',   last4: '', type: 'credit', enabled: false, bindNote: '', dueDay: 22, initialDebt: 0, verifiedAt: null }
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
  s.baselineIncome = 15000;
  s.savingsGoal = 3000;
  s.payday = 25;
  s.accounts = [
    { id: 'acc_wx',     name: '微信支付', last4: '', type: 'liquid', enabled: true, initialBalance: 1680, verifiedAt: null },
    { id: 'acc_debit',  name: '储蓄卡',   last4: '', type: 'liquid', enabled: true, initialBalance: 28600, verifiedAt: null },
    { id: 'acc_credit', name: '信用卡',   last4: '', type: 'credit', enabled: true, bindNote: '微信默认绑卡', dueDay: 22, initialDebt: 920, verifiedAt: null }
  ];
  s.defaultAccountId = 'acc_credit';
  s.fixedBills = [
    { id: 'f1', name: '房租（含水电预留）', amount: 4200, utilityReserve: 100, cycle: 'monthly', dueDay: 19, paidThisMonth: false },
    { id: 'f2', name: '视频年费会员', amount: 240, utilityReserve: 0, cycle: 'yearly', dueDay: null, paidThisMonth: false }
  ];
  const today = getTodayISO();
  s.transactions = [
    { id: 't1', kind: 'expense', date: `${today} 08:42`, merchant: '瑞幸生椰拿铁', amount: 18, category: '咖啡', accountId: 'acc_credit', feeling: 'essential', reflection: null },
    { id: 't2', kind: 'expense', date: `${shiftDaysISO(-8)} 21:05`, merchant: '复古卫衣', amount: 268, category: '购物', accountId: 'acc_credit', feeling: 'neutral', reflection: null },
    { id: 't3', kind: 'expense', date: `${shiftDaysISO(-9)} 19:30`, merchant: '和老友吃潮汕火锅 AA', amount: 156, category: '餐饮', accountId: 'acc_credit', feeling: 'happy', reflection: 'worth' }
  ];
  return s;
}

function getTodayISO() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function shiftDaysISO(delta) {
  const d = new Date(Date.now() + delta * 86400000);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

let state = loadState();
let obStep = 1;
let obTempFixed = [];
let currentTab = 'home';
let ledgerFilter = 'all';
let ledgerCollapsed = false;
let reportMode = 'month';
let storyIdx = 0;
let draftFeelingOverride = null;
let stagingResult = null;
let isRecording = false;
let recognition = null;
let pendingGuardPrompt = null;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return createFreshState();
}
function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
}
function startWithDemoData() {
  state = createSampleState();
  saveState(); renderAll();
  showToast('已加载示例数据，随时可在设置里清空重新开始');
}
function clearAllToFresh() {
  if (!confirm('确定清空全部本地账单与设置，重新开始吗？')) return;
  state = createFreshState();
  obStep = 1; obTempFixed = []; pendingGuardPrompt = null; stagingResult = null;
  saveState(); renderAll();
}
function replayOnboarding() {
  state.onboarded = false; obStep = 1; obTempFixed = [];
  saveState(); renderAll();
}

function getAccLabel(acc) {
  if (!acc) return '默认账户';
  return acc.last4 ? `${acc.name}(${acc.last4})` : acc.name;
}

// ==================== GHOST SVG ====================
function resolveActiveGhostSkin() {
  if (state.ghostOverride && state.ghostOverride !== 'auto') {
    const f = GHOST_THEMES.find(x => x.id === state.ghostOverride);
    return { skin: state.ghostOverride, badge: f ? f.label : '日常装扮' };
  }
  const now = new Date();
  const month = now.getMonth() + 1, day = now.getDate(), hour = now.getHours();
  if (day === Number(state.payday)) return { skin: 'payday', badge: '👑 发薪日限定' };
  if (month === 12 && day >= 15 && day <= 26) return { skin: 'christmas', badge: '🎄 圣诞季限定' };
  if ((month === 1 && day <= 5) || (month === 1 && day >= 25) || (month === 2 && day <= 15)) return { skin: 'newyear', badge: '🏮 新年限定' };
  if ((month === 10 && day >= 25) || (month === 11 && day <= 2)) return { skin: 'halloween', badge: '🎃 万圣节限定' };
  if (hour >= 23 || hour < 5) return { skin: 'latenight', badge: '🌙 深夜熬夜模式' };
  return { skin: 'hat_smile', badge: '✨ 开心小尖帽' };
}

function getGhostSVG(skin = 'christmas', size = 132) {
  let eyes = '', mouth = '', accessory = '', bgParticles = '';
  if (skin === 'christmas') {
    eyes = `<g class="ghost-eyes"><path d="M27 40Q31 35.5 35 40" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M45 40Q49 35.5 53 40" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round" fill="none"/></g>`;
    mouth = `<path d="M36.5 47.5Q40 51.2 43.5 47.5" stroke="var(--ghost-stroke)" stroke-width="2" stroke-linecap="round" fill="none"/>`;
    accessory = `<g class="pom-wiggle"><path d="M24 23C29 9 44 6 55 15L59 22L24 23Z" fill="#C45C5C" stroke="var(--ghost-stroke)" stroke-width="1.9" stroke-linejoin="round"/><rect x="22" y="20" width="35" height="6.2" rx="3.1" fill="#FFFFFF" stroke="var(--ghost-stroke)" stroke-width="1.8"/><circle cx="59.5" cy="22" r="3.8" fill="#FFFFFF" stroke="var(--ghost-stroke)" stroke-width="1.7"/></g>`;
    bgParticles = `<circle class="snow-1" cx="14" cy="18" r="2" fill="var(--accent-lavender)" opacity="0.7"/><circle class="snow-2" cx="68" cy="14" r="1.8" fill="var(--accent-sage)" opacity="0.75"/><circle class="snow-3" cx="20" cy="36" r="1.5" fill="var(--accent-lavender)" opacity="0.6"/>`;
  } else if (skin === 'newyear') {
    eyes = `<g class="ghost-eyes"><path d="M27 40Q31 35.5 35 40" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round" fill="none"/><path d="M45 40Q49 35.5 53 40" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round" fill="none"/></g>`;
    mouth = `<path d="M36.5 47.5Q40 51.2 43.5 47.5" stroke="var(--ghost-stroke)" stroke-width="2" stroke-linecap="round" fill="none"/>`;
    accessory = `<path d="M19.5 51Q40 56 60.5 51V56.5Q40 61.5 19.5 56.5Z" fill="#C85A53" stroke="var(--ghost-stroke)" stroke-width="1.6"/><path d="M48 54L52 65L46 65L43 55Z" fill="#C85A53" stroke="var(--ghost-stroke)" stroke-width="1.5"/><g class="lantern-sway"><line x1="66" y1="22" x2="66" y2="27" stroke="var(--ghost-stroke)" stroke-width="1.5"/><ellipse cx="66" cy="34" rx="5.8" ry="6.8" fill="#C85A53" stroke="var(--ghost-stroke)" stroke-width="1.5"/><line x1="66" y1="41" x2="66" y2="46" stroke="#D4A962" stroke-width="1.8" stroke-linecap="round"/></g>`;
    bgParticles = `<path class="glow-pulse" d="M15 24L16.2 27L19 28L16.2 29L15 32L13.8 29L11 28L13.8 27Z" fill="#D4A962"/>`;
  } else if (skin === 'halloween') {
    eyes = `<g class="ghost-eyes"><circle cx="31" cy="39.5" r="2.2" fill="var(--ghost-stroke)"/><circle cx="49" cy="39.5" r="2.2" fill="var(--ghost-stroke)"/></g>`;
    mouth = `<path d="M37 47.5Q40 50.5 43 47.5" stroke="var(--ghost-stroke)" stroke-width="2" stroke-linecap="round" fill="none"/>`;
    accessory = `<path d="M28 19L40 4L50 19Z" fill="#524670" stroke="var(--ghost-stroke)" stroke-width="1.8" stroke-linejoin="round"/><ellipse cx="39" cy="19.5" rx="15" ry="3" fill="#524670" stroke="var(--ghost-stroke)" stroke-width="1.8"/><g transform="translate(55, 45)"><circle class="glow-pulse" cx="9" cy="11" r="10" fill="#E39D5B" opacity="0.28"/><ellipse cx="9" cy="11" rx="7" ry="6" fill="#D9824B" stroke="var(--ghost-stroke)" stroke-width="1.6"/><path d="M9 5L10 2" stroke="var(--accent-sage)" stroke-width="1.8" stroke-linecap="round"/></g>`;
  } else if (skin === 'payday') {
    eyes = `<g class="ghost-eyes"><path d="M31 36L32.2 39L35 40L32.2 41L31 44L29.8 41L27 40L29.8 39Z" fill="var(--accent-amber)"/><path d="M49 36L50.2 39L53 40L50.2 41L49 44L47.8 41L45 40L47.8 39Z" fill="var(--accent-amber)"/></g>`;
    mouth = `<path d="M36 47.5Q40 52 44 47.5" stroke="var(--ghost-stroke)" stroke-width="2.1" stroke-linecap="round" fill="none"/>`;
    accessory = `<g class="glow-pulse"><path d="M29 19L31 9L37 14L40 7L43 14L49 9L51 19Z" fill="#E3B65B" stroke="var(--ghost-stroke)" stroke-width="1.8" stroke-linejoin="round"/></g>`;
    bgParticles = `<circle class="snow-1" cx="15" cy="18" r="2.1" fill="#E3B65B"/><circle class="snow-2" cx="67" cy="16" r="2.1" fill="var(--accent-sage)"/>`;
  } else if (skin === 'latenight') {
    eyes = `<path d="M27 40H34.5" stroke="var(--ghost-stroke)" stroke-width="2.1" stroke-linecap="round"/><path d="M45.5 40H53" stroke="var(--ghost-stroke)" stroke-width="2.1" stroke-linecap="round"/><circle cx="30.8" cy="42" r="1.5" fill="var(--ghost-stroke)"/><circle cx="49.2" cy="42" r="1.5" fill="var(--ghost-stroke)"/>`;
    mouth = `<circle cx="40" cy="49" r="1.8" stroke="var(--ghost-stroke)" stroke-width="1.8"/>`;
    accessory = `<path d="M18 52Q40 46 62 52V63Q40 59 18 63Z" fill="var(--accent-sage)" opacity="0.32"/><path class="glow-pulse" d="M62 17A6 6 0 1 0 68 24A4.8 4.8 0 1 1 62 17Z" fill="var(--accent-amber)"/>`;
    bgParticles = `<text class="zzz-1" x="55" y="36" font-size="9" font-weight="600" fill="var(--accent-lavender)">z</text><text class="zzz-2" x="61" y="28" font-size="11" font-weight="600" fill="var(--accent-lavender)">Z</text>`;
  } else if (skin === 'hat_smile') {
    eyes = `<g class="ghost-eyes"><path d="M27 40Q31 35.5 35 40" stroke="var(--ghost-stroke)" stroke-width="2.3" stroke-linecap="round" fill="none"/><path d="M45 40Q49 35.5 53 40" stroke="var(--ghost-stroke)" stroke-width="2.3" stroke-linecap="round" fill="none"/></g>`;
    mouth = `<path d="M36.5 47.5Q40 51.5 43.5 47.5" stroke="var(--ghost-stroke)" stroke-width="2.1" stroke-linecap="round" fill="none"/>`;
    accessory = `<path d="M31 18L41 5L49 18Z" fill="var(--accent-sage)" stroke="var(--ghost-stroke)" stroke-width="1.9" stroke-linejoin="round"/><circle cx="41" cy="4.2" r="2.4" fill="var(--accent-warm)"/>`;
    bgParticles = `<path class="glow-pulse" d="M66 24L67.2 27L70 28L67.2 29L66 32L64.8 29L62 28L64.8 27Z" fill="var(--accent-amber)"/>`;
  } else {
    eyes = `<g class="ghost-eyes"><path d="M27 39H35" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round"/><path d="M45 39H53" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linecap="round"/><circle cx="31" cy="41.5" r="1.8" fill="var(--ghost-stroke)"/><circle cx="49" cy="41.5" r="1.8" fill="var(--ghost-stroke)"/></g>`;
    mouth = `<path d="M37 48.5H43" stroke="var(--ghost-stroke)" stroke-width="2" stroke-linecap="round"/>`;
    accessory = `<g transform="translate(56, 44)"><path d="M2 4L4.2 17H12.8L15 4H2Z" fill="var(--bg-card)" stroke="var(--ghost-stroke)" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.5 9.5H13.5L12.8 17H4.2L3.5 9.5Z" fill="var(--accent-lavender)" opacity="0.55"/><path d="M9.5 4L11 -1" stroke="var(--ghost-stroke)" stroke-width="1.6" stroke-linecap="round"/></g>`;
  }

  return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" class="ghost-float" fill="none">${bgParticles}<ellipse cx="40" cy="73" rx="18" ry="3.2" fill="var(--ghost-shadow)"/><path d="M19 64V35C19 22.5 28.4 14 40 14C51.6 14 61 22.5 61 35V64C61 64 55.8 59.2 51.5 63C47.2 66.8 44.2 60.5 40 60.5C35.8 60.5 32.8 66.8 28.5 63C24.2 59.2 19 64 19 64Z" fill="var(--ghost-body)" stroke="var(--ghost-stroke)" stroke-width="2.2" stroke-linejoin="round"/><ellipse class="glow-pulse" cx="25.5" cy="45" rx="3.4" ry="1.9" fill="var(--ghost-blush)"/><ellipse class="glow-pulse" cx="54.5" cy="45" rx="3.4" ry="1.9" fill="var(--ghost-blush)"/>${eyes}${mouth}${skin !== 'newyear' ? `<path d="M40 53L37.9 59L40 61.5L42.1 59L40 53Z" fill="var(--accent-sage)" opacity="0.9"/>` : ''}${accessory}</svg>`;
}

let bubbleTimer = null;
function showGhostBubble(text) {
  const b = document.getElementById('ghostBubble');
  b.textContent = text; b.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => b.classList.remove('show'), 3000);
}
function triggerGhostMotion() {
  const el = document.getElementById('homeGhostArt');
  el.classList.remove('ghost-poke'); void el.offsetWidth; el.classList.add('ghost-poke');
}
function pokeGhost() {
  triggerGhostMotion();
  const { skin } = resolveActiveGhostSkin();
  const lines = POKE_LINES[skin] || POKE_LINES.coffee;
  showGhostBubble(lines[Math.floor(Math.random() * lines.length)]);
}
function openGhostWardrobeModal() {
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">小幽灵节日与动态衣柜</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="grid-2-fixed">
      ${GHOST_THEMES.map(g => {
        const on = state.ghostOverride === g.id;
        return `<button onclick="state.ghostOverride='${g.id}'; saveState(); renderHome(); closeModal(); triggerGhostMotion();" class="subtle-row text-xs" style="text-align:left; border-color:${on ? 'var(--accent-lavender)' : 'var(--border-hairline)'}; background-color:${on ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)'}; color:${on ? 'var(--accent-lavender)' : 'var(--text-main)'};">${g.label}</button>`;
      }).join('')}
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}

// ==================== ONBOARDING (CLEAN GENERIC CHANNELS — NO FAKE CARD NUMBERS!) ====================
function renderOnboarding() {
  [1, 2, 3, 4].forEach(n => {
    document.getElementById('ob-bar-' + n).style.backgroundColor = n <= obStep ? 'var(--accent-lavender)' : 'var(--border-hairline)';
  });
  const box = document.getElementById('obContent');

  if (obStep === 1) {
    const { skin } = resolveActiveGhostSkin();
    box.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px; padding-top:6px;">
        ${getGhostSVG(skin, 118)}
        <div class="stack-sm">
          <div style="font-size:20px; font-weight:600;">欢迎来到幽灵记</div>
          <div class="text-xs text-sub" style="line-height:1.7;">
            数据<strong>100% 存在你的本机</strong>，绝不上传服务器。<br/>
            日常随手记，坐地铁等零碎忘了记也没事，月底拖账单自动去重补齐。
          </div>
        </div>
      </div>
      <div class="stack-sm">
        <button onclick="obStep=2; renderOnboarding()" class="btn-primary btn-tactile" style="width:100%;">开始 30 秒配置（全新空白账本）</button>
        <button onclick="startWithDemoData()" class="text-xs text-sub" style="padding:10px;">先用示例数据逛逛</button>
      </div>
    `;
  } else if (obStep === 2) {
    // Clean generic channels only! Card last-4 digits are added later in Settings or auto-discovered from CSVs!
    box.innerHTML = `
      <div class="stack-md">
        <div class="stack-sm" style="gap:4px;">
          <div style="font-size:18px; font-weight:600;">你平时常用哪些方式付钱？</div>
          <div class="text-xs text-sub">勾选常用渠道并选 1 个默认主力方式；具体银行卡尾号可在后续设置或导入账单时自动识别。</div>
        </div>
        <div class="grid-2-fixed">
          ${state.accounts.map(a => `
            <button onclick="toggleObAcc('${a.id}')" class="subtle-row text-xs font-medium" style="border-color:${a.enabled ? 'var(--accent-lavender)' : 'var(--border-hairline)'}; background-color:${a.enabled ? 'var(--accent-lavender-soft)' : 'var(--bg-subtle)'}; color:${a.enabled ? 'var(--accent-lavender)' : 'var(--text-muted)'};">
              ${a.name} ${a.enabled ? '✓' : ''}
            </button>
          `).join('')}
        </div>
        <div class="stack-sm" style="padding-top:4px;">
          <div class="text-xs text-sub">选 1 个默认主力方式（以后记账不用每次提它）：</div>
          <div class="row-wrap">
            ${state.accounts.filter(a => a.enabled).map(a => {
              const def = state.defaultAccountId === a.id;
              return `<button onclick="state.defaultAccountId='${a.id}'; renderOnboarding()" class="pill-btn" style="background-color:${def ? 'var(--accent-sage-soft)' : 'transparent'}; border-color:${def ? 'var(--accent-sage)' : 'var(--border-hairline)'}; color:${def ? 'var(--accent-sage)' : 'var(--text-sub)'};">默认用 ${a.name}</button>`;
            }).join('')}
          </div>
        </div>
      </div>
      <div class="row-center">
        <button onclick="obStep=1; renderOnboarding()" class="btn-ghost">上一步</button>
        <button onclick="obStep=3; renderOnboarding()" class="btn-primary btn-tactile" style="flex:1;">下一步</button>
      </div>
    `;
  } else if (obStep === 3) {
    box.innerHTML = `
      <div class="stack-md">
        <div class="stack-sm" style="gap:4px;">
          <div style="font-size:18px; font-weight:600;">存钱计划 & 发薪日</div>
          <div class="text-xs text-sub">先锁住每月存钱目标，剩下的再算“今日安心额度”，花完也能稳存。</div>
        </div>
        <div class="stack-sm">
          <div class="subtle-row row-between text-xs">
            <span>本月到账参考基线</span>
            <input id="obBase" type="number" value="${state.baselineIncome}" class="text-sm font-semibold tabular-nums" style="width:100px; text-align:right;" />
          </div>
          <div class="subtle-row row-between text-xs">
            <span style="color:var(--accent-sage); font-weight:500;">每月计划存下</span>
            <input id="obSave" type="number" value="${state.savingsGoal}" class="text-sm font-semibold tabular-nums" style="width:100px; text-align:right; color:var(--accent-sage);" />
          </div>
          <div class="subtle-row row-between text-xs">
            <span>发薪日（每月几号）</span>
            <input id="obPay" type="number" min="1" max="31" value="${state.payday}" class="text-sm font-semibold tabular-nums" style="width:100px; text-align:right;" />
          </div>
        </div>
      </div>
      <div class="row-center">
        <button onclick="obStep=2; renderOnboarding()" class="btn-ghost">上一步</button>
        <button onclick="saveObStep3()" class="btn-primary btn-tactile" style="flex:1;">下一步</button>
      </div>
    `;
  } else {
    box.innerHTML = `
      <div class="stack-md">
        <div class="stack-sm" style="gap:4px;">
          <div style="font-size:18px; font-weight:600;">固定大头账单（可选）</div>
          <div class="text-xs text-sub">房租/水电预留可交后改实付；点 + 可添停车月卡或年费会员（自动 ÷12）。</div>
        </div>
        <div class="subtle-row stack-sm text-xs">
          <div class="row-between"><span>房租 / 房贷（没有填 0）</span><input id="obRentAmt" type="number" value="0" class="font-semibold tabular-nums" style="width:90px; text-align:right;" /></div>
          <div class="row-between"><span class="text-sub">水电预留（交后可改）</span><input id="obUtilAmt" type="number" value="0" class="font-semibold tabular-nums" style="width:90px; text-align:right;" /></div>
          <div class="row-between"><span class="text-sub">每月交租提醒日（号）</span><input id="obRentDay" type="number" min="1" max="31" placeholder="可选" class="font-semibold tabular-nums" style="width:90px; text-align:right;" /></div>
        </div>

        <div class="stack-sm">
          ${obTempFixed.map((item, i) => `
            <div class="subtle-row row-between text-xs" style="padding:8px 12px;">
              <span>${item.name} <span class="text-muted">(${item.cycle === 'yearly' ? `年费¥${item.amount}÷12` : `¥${item.amount}/月`})</span></span>
              <button onclick="obTempFixed.splice(${i},1); renderOnboarding()" class="text-muted">✕</button>
            </div>
          `).join('')}
        </div>

        <div class="row-center" style="gap:6px;">
          <input id="obNewName" type="text" placeholder="如：停车月卡 / 视频年费" class="input-box" style="flex:1;" />
          <input id="obNewAmt" type="number" placeholder="金额" class="input-box tabular-nums" style="width:74px;" />
          <select id="obNewCycle" class="input-box" style="width:76px; padding:10px 6px;">
            <option value="monthly">按月</option>
            <option value="yearly">按年</option>
          </select>
          <button onclick="addObExtraFixed()" class="btn-primary btn-tactile" style="padding:10px 13px;">+</button>
        </div>
      </div>
      <div class="row-center">
        <button onclick="obStep=3; renderOnboarding()" class="btn-ghost">上一步</button>
        <button onclick="finishOnboarding()" class="btn-sage btn-tactile" style="flex:1;">完成，开始记账</button>
      </div>
    `;
  }
}

function toggleObAcc(id) {
  const acc = state.accounts.find(a => a.id === id);
  const enabledCnt = state.accounts.filter(a => a.enabled).length;
  if (acc.enabled && enabledCnt <= 1) { showToast('至少保留 1 个常用方式'); return; }
  acc.enabled = !acc.enabled;
  if (state.defaultAccountId === id && !acc.enabled) state.defaultAccountId = state.accounts.find(a => a.enabled).id;
  renderOnboarding();
}
function saveObStep3() {
  const b = parseFloat(document.getElementById('obBase').value);
  const s = parseFloat(document.getElementById('obSave').value);
  const p = parseInt(document.getElementById('obPay').value);
  if (b > 0) state.baselineIncome = b;
  if (!isNaN(s) && s >= 0) state.savingsGoal = s;
  if (p >= 1 && p <= 31) state.payday = p;
  obStep = 4; renderOnboarding();
}
function addObExtraFixed() {
  const name = document.getElementById('obNewName').value.trim();
  const amount = parseFloat(document.getElementById('obNewAmt').value);
  const cycle = document.getElementById('obNewCycle').value;
  if (!name || !amount || amount <= 0) { showToast('填好名称和金额点 + 即可'); return; }
  obTempFixed.push({ id: 'f_' + Date.now(), name, amount, utilityReserve: 0, cycle, dueDay: null, paidThisMonth: false });
  renderOnboarding();
}
function finishOnboarding() {
  const rAmt = parseFloat(document.getElementById('obRentAmt').value) || 0;
  const uAmt = parseFloat(document.getElementById('obUtilAmt').value) || 0;
  const rDay = parseInt(document.getElementById('obRentDay').value) || null;
  state.fixedBills = [];
  if (rAmt > 0 || uAmt > 0) {
    state.fixedBills.push({ id: 'f_rent', name: uAmt > 0 ? '房租（含水电预留）' : '房租 / 房贷', amount: rAmt, utilityReserve: uAmt, cycle: 'monthly', dueDay: rDay, paidThisMonth: false });
  }
  if (obTempFixed.length > 0) {
    state.fixedBills = state.fixedBills.concat(obTempFixed);
    obTempFixed = [];
  }
  state.onboarded = true;
  saveState(); renderAll();
  setTimeout(() => showGhostBubble('准备好啦，随时记账或导入账单吧'), 300);
}

// ==================== METRICS ====================
function getFixedMonthlyCost(b) {
  const base = b.cycle === 'yearly' ? (Number(b.amount || 0) / 12) : Number(b.amount || 0);
  return base + Number(b.utilityReserve || 0);
}

function getMetrics() {
  const fixedTotal = state.fixedBills.reduce((s, b) => s + getFixedMonthlyCost(b), 0);
  const nowMonthPrefix = getTodayISO().slice(0, 7);
  const expenses = state.transactions.filter(t => t.kind === 'expense');
  const monthExpenses = expenses.filter(t => t.date.startsWith(nowMonthPrefix));
  const spentTotal = monthExpenses.reduce((s, t) => s + Number(t.amount || 0), 0);
  const disposable = state.baselineIncome - fixedTotal - Number(state.savingsGoal || 0) - spentTotal;

  const today = new Date().getDate();
  let daysToPayday = state.payday - today;
  if (daysToPayday <= 0) daysToPayday += 30;
  const dailySafe = Math.max(0, disposable / Math.max(1, daysToPayday));

  const todayStr = getTodayISO();
  const todaySpent = expenses.filter(t => t.date.startsWith(todayStr)).reduce((s, t) => s + t.amount, 0);

  const computedAccounts = state.accounts.filter(a => a.enabled).map(acc => {
    const isCalibrated = Boolean(acc.verifiedAt || Number(acc.initialBalance || 0) !== 0 || Number(acc.initialDebt || 0) !== 0);
    if (acc.type === 'liquid') {
      let bal = Number(acc.initialBalance || 0);
      state.transactions.forEach(t => {
        if (t.kind === 'expense' && t.accountId === acc.id) bal -= t.amount;
        if (t.kind === 'transfer') {
          if (t.fromAccountId === acc.id) bal -= t.amount;
          if (t.toAccountId === acc.id) bal += t.amount;
        }
      });
      return { ...acc, isCalibrated, currentValue: bal };
    } else {
      let debt = Number(acc.initialDebt || 0);
      state.transactions.forEach(t => {
        if (t.kind === 'expense' && t.accountId === acc.id) debt += t.amount;
        if (t.kind === 'transfer' && t.toAccountId === acc.id) debt -= t.amount;
      });
      return { ...acc, isCalibrated, currentValue: Math.max(0, debt) };
    }
  });

  const liquidAccounts = computedAccounts.filter(a => a.type === 'liquid');
  const creditAccounts = computedAccounts.filter(a => a.type === 'credit');
  const calibratedCount = computedAccounts.filter(a => a.isCalibrated).length;
  const liquidTotal = liquidAccounts.filter(a => a.isCalibrated).reduce((s, a) => s + a.currentValue, 0);
  const creditTotal = creditAccounts.filter(a => a.isCalibrated).reduce((s, a) => s + a.currentValue, 0);
  const netAssets = liquidTotal - creditTotal;

  const upcomingList = [];
  state.fixedBills.filter(b => !b.paidThisMonth && b.dueDay).forEach(b => {
    let diff = b.dueDay - today; if (diff < 0) diff += 30;
    if (diff <= 7) upcomingList.push({ type: 'fixed', id: b.id, title: b.name, daysUntil: diff, amount: b.amount, utilityReserve: b.utilityReserve });
  });
  creditAccounts.filter(c => c.currentValue > 0 && c.dueDay).forEach(c => {
    let diff = c.dueDay - today; if (diff < 0) diff += 30;
    if (diff <= 7) upcomingList.push({ type: 'credit', id: c.id, title: `${getAccLabel(c)} 还款`, daysUntil: diff, amount: c.currentValue });
  });
  upcomingList.sort((a, b) => a.daysUntil - b.daysUntil);

  return { fixedTotal, spentTotal, disposable, daysToPayday, dailySafe, todaySpent, liquidAccounts, creditAccounts, calibratedCount, liquidTotal, creditTotal, netAssets, upcoming: upcomingList[0] || null };
}

// ==================== QUICK PARSER & VOICE ====================
function matchAccountFromText(raw) {
  for (const a of state.accounts.filter(x => x.enabled)) {
    if (a.last4 && raw.includes(a.last4)) return a;
    if (raw.includes(a.name.slice(0, 2))) return a;
  }
  if (/信用卡|花呗/.test(raw)) return state.accounts.find(a => a.type === 'credit' && a.enabled);
  if (/微信/.test(raw)) return state.accounts.find(a => a.name.includes('微信') && a.enabled);
  if (/支付宝/.test(raw)) return state.accounts.find(a => a.name.includes('支付宝') && a.enabled);
  return null;
}

function parseQuickInput(text) {
  const raw = text.trim();
  if (!raw) return null;
  const amtMatch = raw.match(/(\d+(?:\.\d{1,2})?)/);
  const amount = amtMatch ? parseFloat(amtMatch[1]) : 0;

  if (/转到|转给|转|提现|还信用卡|还款/.test(raw)) {
    const enabled = state.accounts.filter(a => a.enabled);
    let fromAcc = enabled.find(a => a.type === 'liquid') || enabled[0];
    let toAcc = enabled.find(a => a.type === 'credit') || enabled[1] || enabled[0];
    if (/转/.test(raw)) {
      const [l, r] = raw.split(/转到|转给|转/);
      const f = matchAccountFromText(l || ''), t = matchAccountFromText(r || '');
      if (f) fromAcc = f;
      if (t) toAcc = t;
    } else if (/还/.test(raw)) {
      const f = matchAccountFromText(raw.split('还')[0] || '');
      if (f && f.type === 'liquid') fromAcc = f;
      const cc = enabled.find(a => a.type === 'credit');
      if (cc) toAcc = cc;
    }
    return { kind: 'transfer', amount, fromAccount: fromAcc, toAccount: toAcc, merchant: toAcc?.type === 'credit' ? '还信用卡（内部转账）' : '账户间内部转账' };
  }

  const matchedAcc = matchAccountFromText(raw) || state.accounts.find(a => a.id === state.defaultAccountId) || state.accounts.find(a => a.enabled) || state.accounts[0];
  let category = '其他';
  if (/咖啡|瑞幸|星巴克|奶茶|拿铁/.test(raw)) category = '咖啡';
  else if (/超市|盒马|山姆|永辉|沃尔玛|买菜/.test(raw)) category = '超市';
  else if (/饭|面|火锅|外卖|麻辣烫|沙拉|吃/.test(raw)) category = '餐饮';
  else if (/打车|滴滴|地铁|乘车码|公交|停车/.test(raw)) category = '通勤';
  else if (/买|衣|卫衣|鞋|淘宝|京东|盲盒|手办/.test(raw)) category = '购物';
  else if (/电影|游戏|steam/.test(raw)) category = '娱乐';

  const isEssential = state.learnedRules.essentialMerchants.some(kw => raw.includes(kw)) || ['超市', '通勤', '咖啡'].includes(category);
  let feeling = draftFeelingOverride;
  if (!feeling) {
    if (isEssential) feeling = 'essential';
    else if (/开心|超值|值得|好吃|喜欢/.test(raw)) feeling = 'happy';
    else if (/加班|累|委屈|解压|深夜|哄/.test(raw)) feeling = 'treat';
    else feeling = 'neutral';
  }

  let merchant = raw.replace(/(\d+(?:\.\d{1,2})?)\s*(元|块)?/g, '').replace(/支付宝|微信|信用卡|储蓄卡|花了/g, '').replace(/^[刚今天刚才晚上中午早上]+/, '').replace(/[，,。！!]+/g, ' ').trim();
  if (!merchant || merchant.length < 2) merchant = category + '消费';
  if (merchant.length > 16) merchant = merchant.slice(0, 16) + '…';
  return { kind: 'expense', amount, account: matchedAcc, category, feeling, merchant };
}

function previewQuickParse() {
  const val = document.getElementById('quickInput').value;
  const box = document.getElementById('quickPreview');
  const guardBox = document.getElementById('gentleGuardBanner');
  const p = parseQuickInput(val);
  if (!p || !p.amount) { box.classList.add('hidden'); guardBox.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  if (p.kind === 'transfer') {
    document.getElementById('draftFeelingBtn').classList.add('hidden');
    guardBox.classList.add('hidden');
    document.getElementById('quickPreviewTags').innerHTML = `
      <span style="padding:2px 8px; border-radius:999px; background-color:var(--accent-lavender-soft); color:var(--accent-lavender); font-weight:500;">⇄ 内部转账</span>
      <span class="font-semibold tabular-nums">¥${p.amount.toFixed(2)}</span>
      <span class="text-sub">${getAccLabel(p.fromAccount)} → ${getAccLabel(p.toAccount)}</span>
    `;
  } else {
    document.getElementById('draftFeelingBtn').classList.remove('hidden');
    const f = FEELINGS.find(x => x.id === p.feeling) || FEELINGS[0];
    document.getElementById('quickPreviewTags').innerHTML = `
      <span class="font-semibold tabular-nums">¥${p.amount.toFixed(2)}</span>
      <span class="text-sub">${p.merchant}</span>
      <span style="padding:2px 8px; border-radius:999px; background-color:var(--bg-subtle); color:var(--text-sub);">${getAccLabel(p.account)}</span>
      <span style="padding:2px 8px; border-radius:999px; background-color:${f.bg}; color:${f.color}; font-weight:500;">${f.label}</span>
    `;
    const th = Number(state.guardThreshold || 150);
    const hitGuard = state.learnedRules.guardCategories.find(g => g.category === p.category && p.amount >= th);
    if (hitGuard) {
      guardBox.classList.remove('hidden');
      document.getElementById('gentleGuardText').textContent = `轻提醒：你之前在「${hitGuard.category}」类有过吃灰记录，这次超过总阈值 ¥${th}，确定喜欢吗？`;
    } else guardBox.classList.add('hidden');
  }
}

function cycleDraftFeeling() {
  const cur = draftFeelingOverride || parseQuickInput(document.getElementById('quickInput').value)?.feeling || 'neutral';
  draftFeelingOverride = FEELINGS[(FEELINGS.findIndex(x => x.id === cur) + 1) % FEELINGS.length].id;
  previewQuickParse();
}

function handleQuickSubmit() {
  const input = document.getElementById('quickInput');
  const p = parseQuickInput(input.value);
  if (!p || p.amount <= 0) { showToast('需要包含金额哦，比如“吃面 28”'); return; }
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const dateStr = `${getTodayISO()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  if (p.kind === 'transfer') {
    state.transactions.unshift({ id: 'tr_' + Date.now(), kind: 'transfer', date: dateStr, merchant: p.merchant, amount: p.amount, fromAccountId: p.fromAccount.id, toAccountId: p.toAccount.id });
    showGhostBubble('内部转账已更新两边余额 ⇄');
  } else {
    state.transactions.unshift({ id: 't_' + Date.now(), kind: 'expense', date: dateStr, merchant: p.merchant, amount: p.amount, category: p.category, accountId: p.account.id, feeling: p.feeling, reflection: null });
    showGhostBubble(`已记入 ${getAccLabel(p.account)}`);
  }
  input.value = ''; draftFeelingOverride = null;
  document.getElementById('quickPreview').classList.add('hidden');
  document.getElementById('gentleGuardBanner').classList.add('hidden');
  saveState(); renderAll(); triggerGhostMotion();
}

function toggleVoiceInput() {
  const btn = document.getElementById('voiceBtn');
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (isRecording && recognition) { recognition.stop(); isRecording = false; btn.classList.remove('mic-recording'); return; }
  if (!SpeechRec) { showToast('当前浏览器不支持原生语音识别，可直接用手机输入法语音键'); return; }
  try {
    recognition = new SpeechRec(); recognition.lang = 'zh-CN'; isRecording = true;
    btn.classList.add('mic-recording');
    recognition.onresult = (e) => { document.getElementById('quickInput').value = e.results[0][0].transcript; previewQuickParse(); };
    recognition.onend = () => { isRecording = false; btn.classList.remove('mic-recording'); };
    recognition.start();
  } catch (e) { showToast('无法启动麦克风，请直接打字'); }
}

// ==================== REAL WECHAT / ALIPAY / BANK CSV PARSER ====================
function handleFileDrop(e) { e.preventDefault(); document.getElementById('dropZone').style.borderColor = 'var(--border-strong)'; if (e.dataTransfer.files?.length) processUploadedFiles(Array.from(e.dataTransfer.files)); }
function handleFileSelect(e) { if (e.target.files?.length) { processUploadedFiles(Array.from(e.target.files)); e.target.value = ''; } }

function decodeSmartBuffer(buf) {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (/交易时间|交易创建时间|记账日期|交易对方|金额|商品/i.test(utf8)) return utf8;
  try { return new TextDecoder('gb18030').decode(buf); } catch (e) { return utf8; }
}

async function readFileSmartEncoding(file) {
  return decodeSmartBuffer(await file.arrayBuffer());
}

function splitCSVLine(line) {
  const res = []; let cur = '', inQ = false;
  for (const ch of line) {
    if (ch === '"') inQ = !inQ;
    else if (ch === ',' && !inQ) { res.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  res.push(cur.trim());
  return res;
}

// Pure JS zero-CDN ZIP reader (used for both .xlsx Excel bills and unencrypted .zip archives)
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
  const entries = [];

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const flags = view.getUint16(ptr + 8, true);
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (flags & 1) { hasEncrypted = true; continue; }
    if (name.endsWith('/')) continue;

    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compBytes = bytes.subarray(dataStart, dataStart + compSize);

    let dataBuf = null;
    if (method === 0) {
      dataBuf = compBytes.slice().buffer;
    } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('deflate-raw');
        dataBuf = await new Response(new Blob([compBytes]).stream().pipeThrough(ds)).arrayBuffer();
      } catch (e) {}
    }
    if (dataBuf) entries.push({ name, data: dataBuf });
  }
  return { encrypted: hasEncrypted, entries };
}

function colRefToIndex(ref) {
  const letters = (ref || '').replace(/\d+/g, '');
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
  const sheetEntry = entries.find(e => /xl\/worksheets\/sheet1\.xml$/i.test(e.name)) || entries.find(e => /xl\/worksheets\/sheet\d+\.xml$/i.test(e.name));
  if (!sheetEntry) return [];

  const parser = new DOMParser();
  const sharedStrings = [];
  if (ssEntry) {
    const ssDoc = parser.parseFromString(new TextDecoder('utf-8').decode(ssEntry.data), 'application/xml');
    ssDoc.querySelectorAll('si').forEach(si => {
      const txt = Array.from(si.querySelectorAll('t')).map(t => t.textContent).join('');
      sharedStrings.push(txt);
    });
  }

  const sheetDoc = parser.parseFromString(new TextDecoder('utf-8').decode(sheetEntry.data), 'application/xml');
  const rows = [];
  sheetDoc.querySelectorAll('row').forEach(rowEl => {
    const rowArr = [];
    rowEl.querySelectorAll('c').forEach(c => {
      const idx = colRefToIndex(c.getAttribute('r'));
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
      rowArr[idx] = val.trim();
    });
    if (rowArr.some(x => x)) rows.push(rowArr.map(x => x || ''));
  });
  return parseBillRows(rows, fileName);
}

function parseBillCSVText(text, fileName) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
  const rows = lines.map(splitCSVLine);
  return parseBillRows(rows, fileName);
}

function parseBillRows(rows, fileName, pdfMeta = null) {
  let headerIdx = -1, fileChannel = pdfMeta?.fileChannel || '储蓄卡';
  for (let i = 0; i < Math.min(rows.length, 35); i++) {
    const joined = rows[i].join(',');
    if (/交易时间|交易创建时间|付款时间/.test(joined) && /金额|交易对方|商品/.test(joined)) {
      headerIdx = i;
      fileChannel = /微信|支付方式/.test(joined) && !/收\/付款方式/.test(joined) ? '微信支付' : '支付宝';
      break;
    }
    if (/记账日期|交易日期|日期|时间/.test(joined) && /金额|支出/.test(joined)) {
      headerIdx = i;
      if (!pdfMeta) {
        fileChannel = /微信/.test(fileName) ? '微信支付' : (/支付宝/.test(fileName) ? '支付宝' : '储蓄卡');
      }
      break;
    }
  }
  if (headerIdx === -1) return [];
  const h = rows[headerIdx];
  const iTime = h.findIndex(x => /交易时间|交易创建时间|付款时间|记账日期|日期|时间/.test(x));
  const iSum  = h.findIndex(x => /交易摘要|摘要|交易类型|交易分类/.test(x));
  const iPeer = h.findIndex(x => /交易对方|对手信息|商户/.test(x));
  const iItem = h.findIndex(x => /商品|说明/.test(x));
  const iDir  = h.findIndex(x => /收\/支|收支/.test(x));
  const iAmt  = h.findIndex(x => /交易金额|金额|支出/.test(x));
  const iBal  = h.findIndex(x => /联机余额|账户余额|余额/.test(x));
  const iPay  = h.findIndex(x => /支付方式|收\/付款方式/.test(x));
  const iStat = h.findIndex(x => /状态/.test(x));

  const out = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const c = rows[i];
    if (c.length < 3) continue;
    const timeStr = parseExcelDateIfSerial(c[iTime] || '').replace(/\//g, '-').slice(0, 16);
    if (!/\d{4}-\d{1,2}-\d{1,2}/.test(timeStr)) continue;

    // Capture latest running balance if present (useful for aligning real card balance!)
    if (pdfMeta && iBal >= 0 && c[iBal]) {
      const bVal = parseFloat(String(c[iBal]).replace(/[¥￥,\s]/g, ''));
      if (!isNaN(bVal)) pdfMeta.latestBalance = bVal;
    }

    const status = iStat >= 0 ? (c[iStat] || '') : '';
    if (/关闭|失败|已全额退款/.test(status)) continue;

    const rawAmtStr = String(c[iAmt] || '').replace(/[¥￥,\s]/g, '');
    const signedAmt = parseFloat(rawAmtStr);
    if (!signedAmt || isNaN(signedAmt)) continue;

    // STRICT direction check: never count incomes, refunds, or neutral '/' rows as expenses!
    let dir = '支出';
    if (iDir >= 0) {
      dir = (c[iDir] || '').trim();
      if (!/支出/.test(dir)) continue; // skips 收入, /, 不计收支, 中性交易
    } else {
      // Bank statement without 收/支 column (e.g. CMB): ONLY negative amounts are outflows!
      if (signedAmt > 0) continue;
    }

    const amount = Math.abs(signedAmt);
    const summary = iSum >= 0 ? (c[iSum] || '').trim() : '';
    const peer = iPeer >= 0 ? (c[iPeer] || '').trim() : '';
    const item = iItem >= 0 ? (c[iItem] || '').trim() : '';
    let merchant = peer || item || summary || '消费记录';
    if (item && item !== '/' && item !== peer && merchant.length < 10) merchant = `${peer}·${item}`;
    if (summary && !merchant.includes(summary) && /黄金|银证|理财|基金|信用卡|转账/.test(summary)) {
      merchant = `${summary}·${merchant}`;
    }
    merchant = merchant.slice(0, 26);

    const payMethod = pdfMeta?.bankLabel || (iPay >= 0 ? (c[iPay] || fileChannel) : fileChannel);
    out.push({
      date: timeStr.length === 10 ? `${timeStr} 12:00` : timeStr,
      merchant,
      summary,
      peer,
      amount,
      payMethod,
      dir,
      fileChannel,
      accountHolderName: pdfMeta?.accountHolderName || ''
    });
  }
  return out;
}

function extractLast4(str) {
  const m = (str || '').match(/[\(（]?(\d{4})[\)）]?\D*$/);
  return m ? m[1] : '';
}

function resolveOrAutoCreateAccount(payMethod, fileChannel) {
  const last4 = extractLast4(payMethod);
  if (last4) {
    const existing = state.accounts.find(a => a.last4 === last4);
    if (existing) return existing;
    const isCredit = /信用|贷记|花呗/.test(payMethod);
    const bankMatch = payMethod.match(/(招商|工商|建设|农业|中国|交通|浦发|中信|光大|民生|广发|平安|兴业|邮储|北京|上海|宁波)/);
    const bankName = bankMatch ? bankMatch[1] + (isCredit ? '信用卡' : '储蓄卡') : (isCredit ? '信用卡' : '银行卡');
    const newAcc = { id: 'acc_' + last4 + '_' + Date.now(), name: bankName, last4, type: isCredit ? 'credit' : 'liquid', enabled: true, initialBalance: 0, initialDebt: 0, dueDay: isCredit ? 22 : null, bindNote: fileChannel === '微信支付' && isCredit ? '微信绑卡' : '', verifiedAt: null, lastStatementBalance: null };
    state.accounts.push(newAcc);
    if (!state.learnedRules.selfCardLast4s.includes(last4)) state.learnedRules.selfCardLast4s.push(last4);
    return newAcc;
  }
  const byName = state.accounts.find(a => a.enabled && (payMethod.includes(a.name.slice(0, 2)) || fileChannel.includes(a.name.slice(0, 2))));
  return byName || state.accounts.find(a => a.id === state.defaultAccountId) || state.accounts[0];
}

function classifyMerchant(fullText, merchantName = '') {
  if (/咖啡|瑞幸|星巴克|库迪|Manner|喜茶|奈雪|霸王茶姬|蜜雪|茶百道|奶茶|茶饮/i.test(fullText)) return '咖啡茶饮';
  if (/美团|三快|汉海信息|大众点评|饿了么|食府|餐厅|餐饮|饭店|酒楼|火锅|烧烤|金拱门|麦当劳|肯德基|必胜客|小吃|面馆|烘焙|蛋糕|外卖|拉面|烤肉|料理/i.test(fullText)) return '餐饮美食';
  if (/超市|盒马|山姆|永辉|沃尔玛|大润发|华润万家|朴朴|叮咚|便利店|美宜佳|美加|全家|罗森|7-11|水果|生鲜|百货/i.test(fullText)) return '超市便利';
  if (/顺易通|捷停车|停车|汽车|小米汽车|小米景明|车险|财产保险|保险|加油|石化|石油|充电|ETC|高速|地铁|乘车码|公交|滴滴|高德|曹操|12306|铁路|航空|机票|携程|飞猪|去哪儿/i.test(fullText)) return '汽车出行';
  if (/腾讯游戏|游戏|Steam|网易|影院|电影|猫眼|淘票票|大麦|演唱会|KTV|剧本杀|健身|台球|会员|视频|音乐|B站|爱奇艺|优酷/i.test(fullText)) return '休闲娱乐';
  if (/淘宝|天猫|京东|拼多多|唯品会|得物|时装|服饰|服装|鞋|优衣库|ZARA|小米商城|Apple|苹果|数码|商贸|商城/i.test(fullText)) return '网购服饰';
  if (/医院|诊所|药房|药店|体检|口腔|牙科|医药|医疗/i.test(fullText)) return '医疗健康';
  if (/物业|电网|供电|水务|燃气|房租|移动|联通|电信|宽带|话费/i.test(fullText)) return '居家通讯';
  if (/小额贷款|消费金融|分期|借呗|微粒贷/i.test(fullText)) return '借贷分期';
  if (/群收款|红包|随礼|聚餐|AA/i.test(fullText)) return '社交人情';
  // Pure 2-3 Chinese character personal name (e.g. individual transfer / AA / small vendor)
  const cleanM = (merchantName || '').trim();
  if (/^[\u4e00-\u9fa5]{2,3}$/.test(cleanM) && !/快捷支付|银联|超市|餐饮|地铁|公交|外卖|其他/.test(cleanM)) return '社交人情';
  return '其他';
}

function runSmartImportAnalysis(rawRecords, importMeta = null) {
  const uncertain = [], highlights = [], normals = [];
  const INVEST_RE = /提现|充值|余额宝|零钱通|朝朝宝|理财|基金|黄金账户|账户金|积存金|贵金属|银证转账|第三方存管|证券|期货|定期存款|结构性存款|还信用卡|信用卡还款|花呗还款|白条还款|不计收支|转入零钱通/;

  for (const rec of rawRecords) {
    const fullText = `${rec.summary || ''} ${rec.merchant || ''} ${rec.peer || ''} ${rec.dir || ''}`;
    const last4 = extractLast4(rec.merchant) || extractLast4(rec.payMethod);

    // Layer 1A: Investment / Gold / Securities / Wealth Management / Credit Card Repayment (NOT consumption!)
    if (INVEST_RE.test(fullText)) {
      highlights.push({ ...rec, reason: '投资理财 / 黄金证券 / 还款周转（不计入消费）' });
      continue;
    }

    // Layer 1B: Same-name self-transfer detected from bank PDF header (户名)!
    if (/转账|汇款|互转/.test(fullText) && rec.accountHolderName && (rec.peer === rec.accountHolderName || rec.merchant.includes(rec.accountHolderName))) {
      highlights.push({ ...rec, reason: `同名自有账户互转（不计入消费）` });
      continue;
    }

    // Layer 1C: Transfer to another card with last-4 digits
    if (/转账|互转/.test(rec.merchant) && last4) {
      if (state.learnedRules.selfCardLast4s.includes(last4)) {
        highlights.push({ ...rec, reason: `尾号 (${last4}) 在自有卡记忆中 → 自动归为内部转账` });
        continue;
      } else {
        uncertain.push({ id: 'u_' + Math.random().toString(36).slice(2, 7), type: 'self_card', last4, rec, question: `发现尾号 (${last4}) 的转账「${rec.merchant} · ¥${rec.amount}」— 这是你自己的卡（算内部转账）还是付给别人？`, resolved: null });
        continue;
      }
    }

    // Layer 2: Same-day same-amount dedup against existing records
    const dup = state.transactions.find(t => t.kind === 'expense' && Math.abs(t.amount - rec.amount) < 0.01 && t.date.slice(0, 10) === rec.date.slice(0, 10));
    if (dup) {
      highlights.push({ ...rec, reason: `与已记「${dup.merchant}」同日同金额，已自动合并去重` });
      continue;
    }

    // Layer 3: Large supermarket / wholesale 1-time confirmation
    if (rec.amount >= 300 && /山姆|开市客|Costco|大润发|麦德龙/.test(rec.merchant)) {
      const kw = rec.merchant.slice(0, 2);
      if (state.learnedRules.essentialMerchants.includes(kw)) {
        normals.push({ ...rec, category: '超市便利', feeling: 'essential', note: '记忆白名单→刚需' });
        continue;
      } else {
        uncertain.push({ id: 'u_' + Math.random().toString(36).slice(2, 7), type: 'essential_merchant', keyword: kw, rec, question: `「${rec.merchant} · ¥${rec.amount}」金额较大 — 以后把「${kw}」永久归为日常刚需（免 7 天回看）吗？`, resolved: null });
        continue;
      }
    }

    const cat = classifyMerchant(fullText, rec.peer || rec.merchant);
    const isEss = state.learnedRules.essentialMerchants.some(kw => fullText.includes(kw)) || ['超市便利', '医疗健康', '居家通讯'].includes(cat);
    normals.push({ ...rec, category: cat, feeling: isEss ? 'essential' : 'neutral' });
  }
  stagingResult = { uncertain, highlights, normals, meta: importMeta };
  renderImportStaging();
  renderNav();
}

// ==================== PASSWORD MODAL FOR ENCRYPTED ZIP & PDF ====================
function promptFilePassword(fileName, kind = 'zip', isRetry = false) {
  return new Promise((resolve) => {
    const title = kind === 'pdf' ? '需要 PDF 打开密码' : '需要压缩包解压密码';
    const hint = kind === 'pdf'
      ? '银行流水 PDF 通常以身份证后6位或手机号后6位作为密码。'
      : '微信/支付宝账单的 6 位解压密码可在原邮件或微信通知里看到。';
    document.getElementById('modalBox').innerHTML = `
      <div class="row-between">
        <span class="text-sm font-semibold">${title}</span>
        <button id="pwCancelX" class="text-xs text-muted">✕</button>
      </div>
      <div class="text-xs text-sub" style="line-height:1.5;">
        <div class="font-medium truncate" style="color:var(--text-main); margin-bottom:4px;">${fileName}</div>
        <div>${hint} 密码仅用于本机解密，绝不上传或保存。</div>
      </div>
      ${isRetry ? `<div class="text-xs font-medium" style="color:var(--accent-warm);">密码不正确，请核对后重新输入</div>` : ''}
      <input id="filePwInput" type="password" autocomplete="off" placeholder="输入密码（支持直接粘贴）" class="input-box font-semibold" />
      <div class="row-center" style="justify-content:flex-end;">
        <button id="pwCancelBtn" class="btn-ghost">取消</button>
        <button id="pwSubmitBtn" class="btn-primary btn-tactile">确认解密</button>
      </div>
    `;
    document.getElementById('modalOverlay').classList.remove('hidden');
    const inp = document.getElementById('filePwInput');
    const done = (val) => {
      document.getElementById('modalOverlay').classList.add('hidden');
      resolve(val);
    };
    document.getElementById('pwCancelX').onclick = () => done(null);
    document.getElementById('pwCancelBtn').onclick = () => done(null);
    document.getElementById('pwSubmitBtn').onclick = () => done(inp.value.trim());
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim()); };
    setTimeout(() => inp.focus(), 60);
  });
}

// ==================== ENCRYPTED & UNENCRYPTED ZIP EXTRACTOR (zip.js) ====================
async function parseZipBufferWithPassword(arrayBuffer, fileName) {
  if (typeof zip === 'undefined') {
    const { entries } = await unzipEntries(arrayBuffer);
    return parseExtractedZipEntries(entries, fileName);
  }
  zip.configure({ useWebWorkers: false });
  const reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(arrayBuffer)));
  let results = [];
  try {
    const entries = await reader.getEntries();
    let password = '';
    const hasEncrypted = entries.some(e => !e.directory && e.encrypted);
    if (hasEncrypted) {
      password = await promptFilePassword(fileName, 'zip', false);
      if (password === null) { await reader.close(); return { records: [], cancelled: true }; }
    }

    for (const entry of entries) {
      if (entry.directory) continue;
      const lower = (entry.filename || '').toLowerCase();
      if (!/\.(csv|txt|xlsx|pdf)$/.test(lower)) continue;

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
            if (password === null) { await reader.close(); return { records: [], cancelled: true }; }
          } else {
            throw err;
          }
        }
      }
      if (!u8) continue;
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      const sub = await parseSingleBuffer(buf, entry.filename);
      results = results.concat(sub.records || []);
    }
  } finally {
    try { await reader.close(); } catch (e) {}
  }
  return { records: results, cancelled: false };
}

async function parseExtractedZipEntries(entries, parentName) {
  let records = [];
  for (const ent of entries) {
    const sub = await parseSingleBuffer(ent.data, ent.name || parentName);
    records = records.concat(sub.records || []);
  }
  return { records, cancelled: false };
}

// ==================== LOCAL PDF BANK STATEMENT PARSER (PDF.js) ====================
async function parsePDFBuffer(arrayBuffer, fileName) {
  if (typeof pdfjsLib === 'undefined') {
    showToast('PDF 引擎未加载完成，请刷新页面后重试');
    return { records: [], isImagePdf: false };
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';

  let pdf = null;
  let password = undefined;
  let isRetry = false;
  for (let tries = 0; tries < 4; tries++) {
    try {
      const task = pdfjsLib.getDocument({
        data: arrayBuffer.slice(0),
        cMapUrl: './vendor/cmaps/',
        cMapPacked: true,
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
    // Merge wrapped counterparty lines (e.g. CMB PDF long merchant names wrapping above/below a date row)
    for (let idx = 0; idx < rows.length; idx++) {
      rows[idx].items.sort((a, b) => a.x - b.x);
      const r = rows[idx];
      const hasDate = r.items.some(i => /^\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}$/.test(i.str));
      if (!hasDate && r.items.length === 1 && r.items[0].x >= 370 && !/^\d+\/\d+$/.test(r.items[0].str)) {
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
      // Combine multiple items in the rightmost counterparty column (x >= 380) into one cell
      const mergedCols = [];
      let peerParts = [];
      for (const it of r.items) {
        if (it.x >= 380) peerParts.push(it.str);
        else mergedCols.push(it.str);
      }
      if (peerParts.length) mergedCols.push(peerParts.join(''));
      allLines.push(mergedCols);
    }
  }

  if (totalChars < 25) {
    return { records: [], isImagePdf: true };
  }

  // Detect bank, account holder name (户名), and card last-4 digits from PDF header BEFORE table parsing!
  const headerText = allLines.slice(0, 20).map(r => r.join(' ')).join(' ');
  const bankMatch = (headerText + ' ' + fileName).match(/(招商|工商|建设|农业|中国|交通|浦发|中信|光大|民生|广发|平安|兴业|邮储|北京|上海|宁波)银行?/);
  const isCreditPdf = /信用卡|贷记卡|账单明细|应还款额/.test(headerText + ' ' + fileName);
  const cardNumMatch = headerText.match(/(?:卡号|账号|账户)[^\d]{0,8}[\d\*Xx\s]{6,22}(\d{4})/);
  const last4 = cardNumMatch ? cardNumMatch[1] : '';
  const holderMatch = headerText.match(/户\s*名\s*[：:]\s*([^\s|账号Account]+)/);
  const accountHolderName = holderMatch ? holderMatch[1].trim() : '';
  const bankLabel = (bankMatch ? bankMatch[1] + (isCreditPdf ? '信用卡' : '储蓄卡') : (isCreditPdf ? '信用卡' : '银行卡')) + (last4 ? `(${last4})` : '');

  const pdfMeta = {
    bankLabel,
    accountHolderName,
    fileChannel: isCreditPdf ? '信用卡' : '储蓄卡',
    latestBalance: null
  };

  // Try structured table parser first (works for CMB, Alipay, WeChat PDFs with headers!)
  const tableRecords = parseBillRows(allLines, fileName, pdfMeta);
  if (tableRecords.length > 0) return { records: tableRecords, isImagePdf: false, meta: pdfMeta };

  // Fallback: Bank statement line-by-line heuristic parser
  const records = [];
  const dateRe = /(\d{4}[-\/\.]\d{1,2}[-\/\.]\d{1,2}|\b20\d{6}\b)/;
  const amtRe = /([+-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})/g;

  for (const tokens of allLines) {
    const line = tokens.join(' ').trim();
    const dm = line.match(dateRe);
    if (!dm) continue;

    let dateStr = dm[1].replace(/[\/\.]/g, '-');
    if (/^\d{8}$/.test(dateStr)) dateStr = `${dateStr.slice(0,4)}-${dateStr.slice(4,6)}-${dateStr.slice(6,8)}`;
    const timeM = line.match(/\b(\d{2}:\d{2})(?::\d{2})?\b/);
    const fullDate = timeM ? `${dateStr} ${timeM[1]}` : `${dateStr} 12:00`;

    const amtMatches = [...line.matchAll(amtRe)].map(m => m[1].replace(/\s+/g, ''));
    if (amtMatches.length === 0) continue;

    // If 2+ amounts on line, second is typically running balance
    if (amtMatches.length >= 2) {
      const bVal = parseFloat(amtMatches[1].replace(/[+,¥￥\s]/g, ''));
      if (!isNaN(bVal)) pdfMeta.latestBalance = bVal;
    }

    let chosenRaw = amtMatches.find(a => a.startsWith('-'));
    let isExpense = !!chosenRaw;
    if (!chosenRaw) {
      chosenRaw = amtMatches[0];
      if (chosenRaw.startsWith('+') || /工资|代发|利息|转入|退款|收入|贷方/.test(line)) {
        isExpense = false;
      } else if (/支出|消费|扣款|快捷支付|财付通|支付宝|美团|微信|借方|转出|POS|网银|刷卡/.test(line) || isCreditPdf) {
        isExpense = true;
      }
    }
    if (!isExpense) continue;

    const amount = Math.abs(parseFloat(chosenRaw.replace(/[+,¥￥\s-]/g, '')));
    if (!amount || isNaN(amount)) continue;

    let summary = line
      .replace(dateRe, '')
      .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, '')
      .replace(amtRe, '')
      .replace(/人民币|CNY|RMB|支出|消费|借|贷/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!summary || summary.length < 2) summary = '银行卡消费';
    summary = summary.slice(0, 26);

    records.push({
      date: fullDate,
      merchant: summary,
      summary,
      peer: '',
      amount,
      payMethod: bankLabel,
      dir: '支出',
      fileChannel: isCreditPdf ? '信用卡' : '储蓄卡',
      accountHolderName
    });
  }
  return { records, isImagePdf: false, meta: pdfMeta };
}

async function parseSingleBuffer(buf, fileName) {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return { records: await parseXLSXBuffer(buf, fileName) };
  }
  if (lower.endsWith('.pdf')) {
    return await parsePDFBuffer(buf, fileName);
  }
  if (lower.endsWith('.zip')) {
    return await parseZipBufferWithPassword(buf, fileName);
  }
  return { records: parseBillCSVText(decodeSmartBuffer(buf), fileName) };
}

async function processUploadedFiles(files) {
  let all = [];
  let sawImagePdf = false;
  let cancelled = false;
  let latestMeta = null;
  showToast('正在本地解析账单…');
  try {
    for (const f of files) {
      const buf = await f.arrayBuffer();
      const res = await parseSingleBuffer(buf, f.name);
      if (res.cancelled) { cancelled = true; break; }
      if (res.isImagePdf) sawImagePdf = true;
      if (res.meta && res.meta.latestBalance !== null) latestMeta = res.meta;
      all = all.concat(res.records || []);
    }
  } catch (err) {
    showToast('文件解析出错：' + (err?.message || '请确认文件未损坏'));
    return;
  }
  if (cancelled && !all.length) {
    showToast('已取消解密');
    return;
  }
  if (!all.length) {
    if (sawImagePdf) {
      showToast('检测到图片/扫描版 PDF，暂无法提取文字；请在银行 App 导出文字版 PDF 或 CSV');
    } else {
      showToast('未识别到标准账单行，可把表头两行发给助手为你精准适配');
    }
    return;
  }
  runSmartImportAnalysis(all, latestMeta);
  showToast(`已解析 ${all.length} 条流出记录，已自动剔除投资/互转`);
}

function runMockMultiChannelImport() {
  runSmartImportAnalysis([
    { date: `${getTodayISO()} 08:15`, merchant: '微信乘车码 · 地铁通勤', amount: 5, payMethod: '微信零钱', dir: '支出', fileChannel: '微信支付' },
    { date: `${getTodayISO()} 11:20`, merchant: '跨行转账至工行卡(3045)', amount: 4200, payMethod: '招商银行储蓄卡(8821)', dir: '支出', fileChannel: '储蓄卡' },
    { date: `${shiftDaysISO(-1)} 16:40`, merchant: '山姆会员商店（家庭日用）', amount: 580, payMethod: '招商银行信用卡(6619)', dir: '支出', fileChannel: '微信支付' }
  ]);
}

function resolveUncertain(uId, choice) {
  const u = stagingResult.uncertain.find(x => x.id === uId); if (!u) return;
  let affected = 0;

  if (u.type === 'self_card') {
    stagingResult.uncertain.forEach(item => {
      if (!item.resolved && item.type === 'self_card' && item.last4 === u.last4) {
        item.resolved = choice;
        affected++;
      }
    });
    if (choice === 'self') {
      if (!state.learnedRules.selfCardLast4s.includes(u.last4)) state.learnedRules.selfCardLast4s.push(u.last4);
      saveState(); renderMemoryChips();
      showToast(`已记住尾号 (${u.last4}) 为自有卡，已同步确认本批 ${affected} 笔 ✓`);
    } else {
      showToast(`已将本批 ${affected} 笔尾号 (${u.last4}) 标记为普通支出`);
    }
  } else if (u.type === 'essential_merchant') {
    stagingResult.uncertain.forEach(item => {
      if (!item.resolved && item.type === 'essential_merchant' && item.keyword === u.keyword) {
        item.resolved = choice;
        affected++;
      }
    });
    if (choice === 'essential') {
      if (!state.learnedRules.essentialMerchants.includes(u.keyword)) state.learnedRules.essentialMerchants.push(u.keyword);
      saveState(); renderMemoryChips();
      showToast(`已将「${u.keyword}」加入刚需白名单，同步确认本批 ${affected} 笔 ✓`);
    } else {
      showToast(`已将本批 ${affected} 笔「${u.keyword}」标记为普通消费`);
    }
  } else {
    u.resolved = choice;
  }
  renderImportStaging(); renderNav();
}

function resolveAllUncertainRecommended() {
  if (!stagingResult) return;
  let cnt = 0;
  stagingResult.uncertain.forEach(u => {
    if (u.resolved) return;
    if (u.type === 'self_card') {
      u.resolved = 'self';
      if (!state.learnedRules.selfCardLast4s.includes(u.last4)) state.learnedRules.selfCardLast4s.push(u.last4);
      cnt++;
    } else if (u.type === 'essential_merchant') {
      u.resolved = 'essential';
      if (!state.learnedRules.essentialMerchants.includes(u.keyword)) state.learnedRules.essentialMerchants.push(u.keyword);
      cnt++;
    }
  });
  saveState(); renderMemoryChips(); renderImportStaging(); renderNav();
  showToast(`已批量确认并记住全部 ${cnt} 笔 ✓`);
}

function renderImportStaging() {
  const box = document.getElementById('importStaging');
  if (!stagingResult) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const pendingUnc = stagingResult.uncertain.filter(u => !u.resolved);
  document.getElementById('statDedup').textContent = stagingResult.highlights.length + stagingResult.uncertain.filter(u => u.resolved === 'self').length;
  document.getElementById('statUncertain').textContent = pendingUnc.length;
  const addedUnc = stagingResult.uncertain.filter(u => u.resolved && u.resolved !== 'self').length;
  document.getElementById('statFinal').textContent = stagingResult.normals.length + addedUnc;

  const uBox = document.getElementById('uncertainBox');
  if (stagingResult.uncertain.length > 0) {
    uBox.classList.remove('hidden');

    // Group pending items by (type + last4/keyword) so the same card/merchant is ONLY asked ONCE!
    const pendingGroups = [];
    const seenKeys = new Map();
    pendingUnc.forEach(u => {
      const key = u.type === 'self_card' ? `card:${u.last4}` : `kw:${u.keyword}`;
      if (seenKeys.has(key)) {
        seenKeys.get(key).count++;
      } else {
        const g = { rep: u, count: 1 };
        seenKeys.set(key, g);
        pendingGroups.push(g);
      }
    });

    const batchBar = pendingGroups.length >= 2
      ? `<div class="row-between" style="padding:2px 2px 4px;"><span class="text-2xs text-muted">共 ${pendingGroups.length} 类待确认（同卡号点一次全部生效）</span><button onclick="resolveAllUncertainRecommended()" class="pill-btn btn-tactile" style="padding:4px 10px; font-size:11px; background-color:var(--accent-sage-soft); color:var(--accent-sage); border-color:transparent;">一键全部按推荐同意</button></div>`
      : '';

    const pendingHTML = pendingGroups.map(({ rep: u, count }) => {
      const batchTag = count > 1 ? ` <strong style="color:var(--accent-amber);">（本批共 ${count} 笔，点一次全部生效）</strong>` : '';
      if (u.type === 'self_card') {
        return `<div class="card card-sm stack-sm text-xs" style="padding:12px; border-color:var(--accent-amber);"><div>${u.question}${batchTag}</div><div class="row-wrap"><button onclick="resolveUncertain('${u.id}','self')" class="btn-primary btn-tactile" style="padding:6px 12px; font-size:12px;">是我的卡（记住，算内部转账）</button><button onclick="resolveUncertain('${u.id}','expense')" class="btn-ghost" style="padding:6px 10px;">付给别人（算支出）</button></div></div>`;
      }
      return `<div class="card card-sm stack-sm text-xs" style="padding:12px; border-color:var(--accent-amber);"><div>${u.question}${batchTag}</div><div class="row-wrap"><button onclick="resolveUncertain('${u.id}','essential')" class="btn-sage btn-tactile" style="padding:6px 12px; font-size:12px;">是的，永久记为刚需</button><button onclick="resolveUncertain('${u.id}','normal')" class="btn-ghost" style="padding:6px 10px;">算普通消费</button></div></div>`;
    }).join('');

    const resolvedCount = stagingResult.uncertain.length - pendingUnc.length;
    const resolvedHTML = resolvedCount > 0
      ? `<div class="card card-sm row-between text-xs" style="padding:9px 12px; background-color:var(--accent-sage-soft); color:var(--accent-sage); border-color:var(--accent-sage);"><span>✓ 已批量确认并记住 ${resolvedCount} 笔</span><span>已生效</span></div>`
      : '';

    document.getElementById('uncertainList').innerHTML = batchBar + pendingHTML + resolvedHTML;
  } else uBox.classList.add('hidden');

  const hiShown = stagingResult.highlights.slice(0, 12);
  const hiExtra = stagingResult.highlights.length - hiShown.length;
  document.getElementById('stagingHighlightList').innerHTML =
    hiShown.map(h => `<div class="card card-sm row-between text-xs" style="padding:10px 12px;"><div style="min-width:0;"><div class="font-medium truncate">${h.merchant}</div><div class="text-2xs" style="color:var(--accent-lavender);">${h.reason}</div></div><span class="tabular-nums text-muted">¥${h.amount.toFixed(0)}</span></div>`).join('')
    + (hiExtra > 0 ? `<div class="text-2xs text-muted" style="text-align:center; padding:4px 0;">…以及另外 ${hiExtra} 笔投资/黄金/互转已自动过滤</div>` : '');

  const normShown = stagingResult.normals.slice(0, 30);
  const normExtra = stagingResult.normals.length - normShown.length;
  document.getElementById('stagingNormalList').innerHTML =
    normShown.map(n => `<div class="card card-sm row-between text-xs" style="padding:8px 12px;"><span class="truncate">${n.date.slice(0,10)} · ${n.merchant} <span class="text-muted">· ${n.category}</span></span><span class="font-medium tabular-nums">¥${n.amount.toFixed(2)}</span></div>`).join('')
    + (normExtra > 0 ? `<div class="text-2xs text-muted" style="text-align:center; padding:4px 0;">…共 ${stagingResult.normals.length} 笔真实消费</div>` : '');
}

function cancelImportStaging() { stagingResult = null; renderImportStaging(); renderNav(); }
function commitImportStaging() {
  if (!stagingResult) return;
  let added = 0;
  let lastAcc = null;
  stagingResult.normals.forEach(n => {
    const acc = resolveOrAutoCreateAccount(n.payMethod, n.fileChannel);
    lastAcc = acc;
    state.transactions.unshift({ id: 'imp_' + Date.now() + Math.random().toString(36).slice(2, 6), kind: 'expense', date: n.date, merchant: n.merchant, amount: n.amount, category: n.category, accountId: acc.id, feeling: n.feeling, reflection: null });
    added++;
  });
  stagingResult.uncertain.forEach(u => {
    if (u.resolved === 'essential' || u.resolved === 'normal' || u.resolved === 'expense') {
      const acc = resolveOrAutoCreateAccount(u.rec.payMethod, u.rec.fileChannel);
      lastAcc = acc;
      state.transactions.unshift({ id: 'imp_' + Date.now() + Math.random().toString(36).slice(2, 6), kind: 'expense', date: u.rec.date, merchant: u.rec.merchant, amount: u.rec.amount, category: u.type === 'essential_merchant' ? '超市' : '其他', accountId: acc.id, feeling: u.resolved === 'essential' ? 'essential' : 'neutral', reflection: null });
      added++;
    }
  });

  // Sort transactions newest-first
  state.transactions.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  // Store bank PDF's latest running balance ONLY as a reference hint (never silently fabricate/overwrite user savings!)
  if (stagingResult.meta && stagingResult.meta.latestBalance !== null && lastAcc && lastAcc.type === 'liquid') {
    lastAcc.lastStatementBalance = stagingResult.meta.latestBalance;
  }

  stagingResult = null; saveState(); renderImportStaging(); renderAll(); switchTab('ledger');
  showToast(`已入账 ${added} 笔真实消费，已自动过滤黄金/证券/同名互转 ✓`);
}

function renderMemoryChips() {
  const chips = [];
  state.learnedRules.selfCardLast4s.forEach(l4 => chips.push({ label: `自有卡尾号 (${l4})`, remove: () => { state.learnedRules.selfCardLast4s = state.learnedRules.selfCardLast4s.filter(x => x !== l4); } }));
  state.learnedRules.essentialMerchants.forEach(kw => chips.push({ label: `「${kw}」→ 刚需`, remove: () => { state.learnedRules.essentialMerchants = state.learnedRules.essentialMerchants.filter(x => x !== kw); } }));
  const th = Number(state.guardThreshold || 150);
  state.learnedRules.guardCategories.forEach(g => chips.push({ label: `「${g.category}」≥¥${th} 轻提醒`, remove: () => { state.learnedRules.guardCategories = state.learnedRules.guardCategories.filter(x => x.category !== g.category); } }));
  document.getElementById('memoryCountBadge').textContent = `${chips.length} 条记忆`;
  document.getElementById('memoryChips').innerHTML = chips.map((c, idx) => `<span class="pill-btn" style="background-color:var(--bg-subtle); color:var(--text-sub); display:inline-flex; align-items:center; gap:6px;">${c.label}<button onclick="removeMemoryChip(${idx})" style="opacity:0.6;">✕</button></span>`).join('');
  window._memRemovers = chips.map(c => c.remove);
}
function removeMemoryChip(idx) { if (window._memRemovers?.[idx]) { window._memRemovers[idx](); saveState(); renderMemoryChips(); } }

// ==================== BACKUP & RESTORE (JSON) ====================
function exportBackupJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `ghost-ledger-backup-${getTodayISO()}.json`;
  a.click(); URL.revokeObjectURL(url);
  showToast('已导出本地 JSON 备份文件');
}
function importBackupJSON(e) {
  const file = e.target.files?.[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.transactions)) {
        state = parsed; saveState(); renderAll(); showToast('已从备份成功恢复数据 ✓');
      } else showToast('备份文件格式不正确');
    } catch (err) { showToast('解析备份文件失败'); }
  };
  reader.readAsText(file); e.target.value = '';
}

// ==================== MODALS ====================
function openPlanModal() {
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">本月基线 & 存钱目标</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="stack-sm text-xs">
      <label class="text-sub">本月实际到账基线（元）</label>
      <input id="mBase" type="number" value="${state.baselineIncome}" class="input-box font-semibold tabular-nums" />
      <label style="color:var(--accent-sage);">每月计划存下（元）</label>
      <input id="mSave" type="number" value="${state.savingsGoal}" class="input-box font-semibold tabular-nums" style="color:var(--accent-sage);" />
    </div>
    <div class="row-center" style="justify-content:flex-end;">
      <button onclick="closeModal()" class="btn-ghost">取消</button>
      <button onclick="const b=parseFloat(document.getElementById('mBase').value),s=parseFloat(document.getElementById('mSave').value); if(b>0) state.baselineIncome=b; if(!isNaN(s)&&s>=0) state.savingsGoal=s; saveState(); renderAll(); closeModal(); showToast('安心额度已更新');" class="btn-primary btn-tactile">保存</button>
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}

function openTransferModal(presetToId = null, presetAmt = '') {
  const liquids = state.accounts.filter(a => a.enabled && a.type === 'liquid');
  const allAccs = state.accounts.filter(a => a.enabled);
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">${presetToId ? '还信用卡（内部转账）' : '记一笔内部转账'}</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="text-xs text-sub">只调整两边余额/待还，绝不重复计入本月消费。</div>
    <div class="row-center">
      <select id="trFrom" class="input-box" style="flex:1;">${liquids.map(a => `<option value="${a.id}">${getAccLabel(a)}</option>`).join('')}</select>
      <span>→</span>
      <select id="trTo" class="input-box" style="flex:1;">${allAccs.map(a => `<option value="${a.id}" ${a.id === presetToId ? 'selected' : ''}>${getAccLabel(a)}</option>`).join('')}</select>
    </div>
    <input id="trAmt" type="number" step="0.01" value="${presetAmt}" placeholder="输入金额" class="input-box font-semibold tabular-nums" />
    <div class="row-center" style="justify-content:flex-end;">
      <button onclick="closeModal()" class="btn-ghost">取消</button>
      <button onclick="submitTransferModal()" class="btn-sage btn-tactile">确认</button>
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}
function submitTransferModal() {
  const f = document.getElementById('trFrom').value, t = document.getElementById('trTo').value;
  const amt = parseFloat(document.getElementById('trAmt').value);
  if (f === t || !amt || amt <= 0) { showToast('请选择不同账户并输入金额'); return; }
  const toAcc = state.accounts.find(a => a.id === t);
  state.transactions.unshift({ id: 'tr_' + Date.now(), kind: 'transfer', date: `${getTodayISO()} 10:00`, merchant: toAcc?.type === 'credit' ? `还${getAccLabel(toAcc)}` : '账户间内部转账', amount: amt, fromAccountId: f, toAccountId: t });
  saveState(); renderAll(); closeModal(); showToast('转账完成，不计入消费 ✓');
}

function openPayBillModal(billId) {
  const b = state.fixedBills.find(x => x.id === billId); if (!b) return;
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">确认已交 · ${b.name}</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="subtle-row row-between text-xs"><span class="text-sub">固定金额</span><span class="font-semibold tabular-nums">¥${b.amount}</span></div>
    ${b.utilityReserve !== undefined ? `<div class="stack-sm text-xs"><label class="text-sub">顺手补录本月实际水电费（原预留 ¥${b.utilityReserve}）</label><input id="actualUtilInput" type="number" value="${b.utilityReserve}" class="input-box font-semibold tabular-nums" /></div>` : ''}
    <div class="row-center" style="justify-content:flex-end;">
      <button onclick="closeModal()" class="btn-ghost">稍后</button>
      <button onclick="const b=state.fixedBills.find(x=>x.id==='${b.id}'); const u=document.getElementById('actualUtilInput'); if(u&&!isNaN(parseFloat(u.value))) b.utilityReserve=parseFloat(u.value); b.paidThisMonth=true; saveState(); renderAll(); closeModal(); showGhostBubble('交租搞定，账也对齐啦 ✓');" class="btn-sage btn-tactile">标记已交</button>
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}

function openReconcileModal(accId) {
  const m = getMetrics();
  const acc = [...m.liquidAccounts, ...m.creditAccounts].find(a => a.id === accId); if (!acc) return;
  const isCredit = acc.type === 'credit';
  const refBtn = (!isCredit && acc.lastStatementBalance != null)
    ? `<button onclick="document.getElementById('realBalInput').value='${acc.lastStatementBalance.toFixed(2)}'" class="pill-btn text-2xs" style="background-color:var(--accent-lavender-soft); color:var(--accent-lavender); border-color:transparent; align-self:flex-start;">填入流水末日参考余额 ¥${acc.lastStatementBalance.toFixed(2)}</button>`
    : '';
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">设置 / 核对 ${getAccLabel(acc)}</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="subtle-row row-between text-xs"><span class="text-sub">${isCredit ? '当前系统记录待还' : '当前系统记录余额'}</span><span class="font-semibold tabular-nums">${acc.isCalibrated ? '¥' + acc.currentValue.toFixed(2) : '尚未设置初始余额'}</span></div>
    ${refBtn}
    <input id="realBalInput" type="number" step="0.01" placeholder="${isCredit ? '输入银行App当前未还账单' : '输入手机里当前真实余额'}" class="input-box font-semibold tabular-nums" />
    <div class="row-center" style="justify-content:flex-end;">
      <button onclick="closeModal()" class="btn-ghost">取消</button>
      <button onclick="applyReconcile('${acc.id}', ${acc.currentValue}, ${isCredit})" class="btn-sage btn-tactile">确认对齐</button>
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}
function applyReconcile(accId, calc, isCredit) {
  const raw = document.getElementById('realBalInput').value;
  if (raw === '') { showToast('请输入真实余额'); return; }
  const real = parseFloat(raw);
  if (isNaN(real)) return;
  const acc = state.accounts.find(a => a.id === accId);
  if (acc) {
    if (isCredit) acc.initialDebt += (real - calc);
    else acc.initialBalance += (real - calc);
    acc.verifiedAt = '已核对 ✓';
  }
  saveState(); renderAll(); closeModal(); showToast('余额已按真实数字对齐 ✓');
}

function openEditAccountModal(id) {
  const a = state.accounts.find(x => x.id === id); if (!a) return;
  document.getElementById('modalBox').innerHTML = `
    <div class="row-between"><span class="text-sm font-semibold">编辑账户 · ${getAccLabel(a)}</span><button onclick="closeModal()" class="text-xs text-muted">✕</button></div>
    <div class="stack-sm text-xs">
      <label class="text-sub">账户名称</label>
      <input id="edAccName" type="text" value="${a.name}" class="input-box" />
      <div class="grid-2-fixed">
        <div class="stack-sm" style="gap:4px;"><label class="text-sub">卡尾号(4位)</label><input id="edAccLast4" type="text" maxlength="4" value="${a.last4 || ''}" class="input-box tabular-nums" /></div>
        ${a.type === 'credit' ? `<div class="stack-sm" style="gap:4px;"><label style="color:var(--accent-amber);">还款日(号)</label><input id="edAccDueDay" type="number" min="1" max="31" value="${a.dueDay || 22}" class="input-box tabular-nums" /></div>` : `<div class="stack-sm" style="gap:4px;"><label class="text-sub">类型</label><div class="input-box text-muted">流动资产</div></div>`}
      </div>
      ${a.type === 'credit' ? `<label class="text-sub">绑卡备注（如：微信默认绑卡）</label><input id="edAccBind" type="text" value="${a.bindNote || ''}" class="input-box" />` : ''}
    </div>
    <div class="row-center" style="justify-content:flex-end;">
      <button onclick="closeModal()" class="btn-ghost">取消</button>
      <button onclick="saveEditAccountModal('${a.id}')" class="btn-primary btn-tactile">保存</button>
    </div>
  `;
  document.getElementById('modalOverlay').classList.remove('hidden');
}
function saveEditAccountModal(id) {
  const a = state.accounts.find(x => x.id === id); if (!a) return;
  const n = document.getElementById('edAccName').value.trim();
  const l4 = document.getElementById('edAccLast4').value.replace(/\D/g, '').slice(0, 4);
  if (n) a.name = n;
  a.last4 = l4;
  if (a.type === 'credit') {
    const d = parseInt(document.getElementById('edAccDueDay').value);
    if (d >= 1 && d <= 31) a.dueDay = d;
    a.bindNote = document.getElementById('edAccBind').value.trim();
  }
  if (l4 && !state.learnedRules.selfCardLast4s.includes(l4)) state.learnedRules.selfCardLast4s.push(l4);
  saveState(); renderAll(); closeModal(); showToast('账户已更新 ✓');
}
function closeModal() { document.getElementById('modalOverlay').classList.add('hidden'); }

// ==================== RENDER ALL ====================
function renderAll() {
  const bgColor = state.theme === 'light' ? '#EFEBF5' : '#15141B';
  document.documentElement.style.backgroundColor = bgColor;
  document.body.style.backgroundColor = bgColor;
  document.getElementById('app').setAttribute('data-theme', state.theme);
  document.getElementById('themeIcon').textContent = state.theme === 'light' ? '☾' : '☀';
  const metaTheme = document.getElementById('metaThemeColor');
  if (metaTheme) metaTheme.setAttribute('content', bgColor);

  const ob = document.getElementById('onboardingView'), shell = document.getElementById('mainShell');
  if (!state.onboarded) { ob.classList.remove('hidden'); shell.classList.add('hidden'); renderOnboarding(); return; }
  ob.classList.add('hidden'); shell.classList.remove('hidden');
  renderNav(); renderHome(); renderLedger(); renderMemoryChips(); renderReports(); renderSettings();
}

function toggleTheme() { state.theme = state.theme === 'light' ? 'dark' : 'light'; saveState(); renderAll(); }
function switchTab(tab) {
  currentTab = tab;
  ['home', 'ledger', 'bills', 'report', 'settings'].forEach(t => document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab));
  document.getElementById('floatingInputBar').classList.toggle('hidden', tab !== 'home');
  renderNav();
  if (tab === 'report') renderReports();
  if (tab === 'settings') renderSettings();
}
function renderNav() {
  document.querySelectorAll('.nav-pill[data-tab]').forEach(btn => {
    const on = btn.getAttribute('data-tab') === currentTab;
    btn.style.backgroundColor = on ? 'var(--accent-lavender-soft)' : 'transparent';
    btn.style.color = on ? 'var(--accent-lavender)' : 'var(--text-sub)';
  });
  const hasPending = !!(stagingResult && stagingResult.uncertain && stagingResult.uncertain.some(u => !u.resolved));
  document.getElementById('navSyncDot').classList.toggle('hidden', !hasPending);
}

function renderHome() {
  const m = getMetrics();
  const { skin, badge } = resolveActiveGhostSkin();
  document.getElementById('homeGhostArt').innerHTML = getGhostSVG(skin, 134);
  document.getElementById('ghostBadgeLabel').textContent = badge;
  document.getElementById('homeDisposable').textContent = `¥${Math.round(m.disposable).toLocaleString('zh-CN')}`;
  document.getElementById('homeSavingsMini').textContent = `¥${Number(state.savingsGoal || 0).toLocaleString('zh-CN')}`;
  document.getElementById('homePaydayCountdown').textContent = m.daysToPayday === 30 ? '🎉 今天是发薪日！' : `距发薪日 ${m.daysToPayday} 天`;

  const defAcc = state.accounts.find(a => a.id === state.defaultAccountId);
  document.getElementById('quickInput').placeholder = `默认 ${getAccLabel(defAcc)}，如：吃面 28`;

  document.getElementById('todaySafeLabel').textContent = `¥${Math.round(m.dailySafe)} / 天`;
  document.getElementById('todaySpentVal').textContent = `¥${m.todaySpent.toFixed(0)}`;
  const pct = Math.min(100, (m.todaySpent / Math.max(1, m.dailySafe)) * 100);
  const bar = document.getElementById('todayPaceBar');
  bar.style.width = Math.max(4, pct) + '%';
  bar.style.backgroundColor = m.todaySpent > m.dailySafe ? 'var(--accent-warm)' : 'var(--accent-sage)';
  document.getElementById('todayStatusHint').textContent = m.todaySpent > m.dailySafe ? '略超今日安心线' : (state.savingsGoal > 0 ? '花完也能稳存目标' : '在安全线内');

  const latest = state.transactions[0];
  const latestBox = document.getElementById('latestTxBox');
  if (latest) {
    if (latest.kind === 'transfer') {
      latestBox.innerHTML = `<div class="row-between text-sm font-medium"><span class="truncate">⇄ ${latest.merchant}</span><span class="tabular-nums">¥${latest.amount.toFixed(0)}</span></div><div class="text-2xs text-muted">内部流转 · 不计消费</div>`;
    } else {
      const acc = state.accounts.find(a => a.id === latest.accountId);
      const f = FEELINGS.find(x => x.id === latest.feeling) || FEELINGS[0];
      latestBox.innerHTML = `<div class="row-between text-sm font-medium"><span class="truncate">${latest.merchant}</span><span class="tabular-nums">-¥${latest.amount.toFixed(0)}</span></div><div class="text-2xs text-muted">${getAccLabel(acc)} · <span style="color:${f.color}">${f.label}</span></div>`;
    }
  } else {
    latestBox.innerHTML = `<div class="text-xs text-muted">还没有记录，记一笔或去账单箱导入吧</div>`;
  }

  const remCard = document.getElementById('upcomingReminderCard');
  if (m.upcoming) {
    remCard.classList.remove('hidden');
    document.getElementById('upcomingTitle').textContent = `${m.upcoming.daysUntil === 0 ? '今天到期' : m.upcoming.daysUntil + ' 天后'} · ${m.upcoming.title}`;
    if (m.upcoming.type === 'credit') {
      document.getElementById('upcomingSub').textContent = `当前本期应还 ¥${m.upcoming.amount.toFixed(2)}`;
      document.getElementById('upcomingActionBtn').textContent = '一键还款';
      document.getElementById('upcomingActionBtn').onclick = () => openTransferModal(m.upcoming.id, m.upcoming.amount.toFixed(2));
    } else {
      document.getElementById('upcomingSub').textContent = m.upcoming.utilityReserve ? `固定 ¥${m.upcoming.amount} + 水电预留 ¥${m.upcoming.utilityReserve}` : `预计 ¥${m.upcoming.amount}`;
      document.getElementById('upcomingActionBtn').textContent = '已交 / 补录';
      document.getElementById('upcomingActionBtn').onclick = () => openPayBillModal(m.upcoming.id);
    }
  } else remCard.classList.add('hidden');
}

const ALL_CATEGORIES = ['餐饮美食', '咖啡茶饮', '超市便利', '汽车出行', '网购服饰', '休闲娱乐', '社交人情', '医疗健康', '居家通讯', '借贷分期', '其他'];

function renderLedger() {
  const m = getMetrics();
  document.getElementById('netAssetsVal').textContent = m.calibratedCount > 0
    ? `¥${m.netAssets.toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`
    : '待核对设置';
  document.getElementById('liquidTotalVal').textContent = m.calibratedCount > 0
    ? `¥${m.liquidTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`
    : '未设置余额';
  document.getElementById('creditTotalVal').textContent = `待还 ¥${m.creditTotal.toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`;

  document.getElementById('liquidAccountGrid').innerHTML = m.liquidAccounts.map(acc => `
    <div class="card card-sm stack-sm" style="padding:15px;">
      <div class="row-between text-xs"><span class="text-sub truncate">${getAccLabel(acc)}</span><span style="color:${acc.verifiedAt ? 'var(--accent-sage)' : 'var(--text-muted)'}; flex-shrink:0;">${acc.verifiedAt || '待核对'}</span></div>
      <div class="num-md tabular-nums" style="color:${acc.isCalibrated ? 'var(--text-main)' : 'var(--text-muted)'};">${acc.isCalibrated ? '¥' + acc.currentValue.toLocaleString('zh-CN', { minimumFractionDigits: 2 }) : '待设置余额'}</div>
      <button onclick="openReconcileModal('${acc.id}')" class="text-xs font-medium" style="text-align:left; color:var(--accent-lavender);">${acc.isCalibrated ? '核对余额 →' : (acc.lastStatementBalance != null ? `核对（流水参考 ¥${acc.lastStatementBalance.toFixed(0)}）→` : '设置真实余额 →')}</button>
    </div>
  `).join('');

  document.getElementById('creditSection').classList.toggle('hidden', m.creditAccounts.length === 0);
  document.getElementById('creditAccountGrid').innerHTML = m.creditAccounts.map(acc => `
    <div class="card card-sm stack-sm" style="padding:15px;">
      <div class="row-between text-xs">
        <span class="text-sub truncate">${getAccLabel(acc)}${acc.bindNote ? ` · ${acc.bindNote}` : ''}</span>
        <button onclick="openEditAccountModal('${acc.id}')" style="color:var(--accent-amber); text-decoration:underline dotted; flex-shrink:0;">每月${acc.dueDay || 22}号还 ✎</button>
      </div>
      <div class="row-between" style="align-items:baseline;">
        <div class="num-md tabular-nums" style="color:${acc.isCalibrated ? 'var(--accent-warm)' : 'var(--text-muted)'};">${acc.isCalibrated ? '待还 ¥' + acc.currentValue.toLocaleString('zh-CN', { minimumFractionDigits: 2 }) : '待核对账单'}</div>
        <span class="text-2xs" style="color:${acc.verifiedAt ? 'var(--accent-sage)' : 'var(--text-muted)'};">${acc.verifiedAt || '待核对'}</span>
      </div>
      <div class="row-between text-xs" style="padding-top:8px; border-top:1px solid var(--border-hairline);">
        <button onclick="openReconcileModal('${acc.id}')" class="text-sub">核对账单</button>
        <button onclick="openTransferModal('${acc.id}', '${acc.currentValue.toFixed(2)}')" class="font-medium" style="color:var(--accent-sage);">去还款 →</button>
      </div>
    </div>
  `).join('');

  const filters = [{ id: 'all', label: '全部' }, { id: 'transfer', label: '内部转账' }, ...m.liquidAccounts.map(a => ({ id: a.id, label: a.name })), ...m.creditAccounts.map(a => ({ id: a.id, label: a.name }))];
  document.getElementById('ledgerFilterRow').innerHTML = filters.map(f => {
    const on = ledgerFilter === f.id;
    return `<button onclick="ledgerFilter='${f.id}'; renderLedger()" class="pill-btn" style="padding:4px 10px; white-space:nowrap; background-color:${on ? 'var(--accent-lavender-soft)' : 'transparent'}; border-color:${on ? 'var(--accent-lavender)' : 'var(--border-hairline)'}; color:${on ? 'var(--accent-lavender)' : 'var(--text-sub)'};">${f.label}</button>`;
  }).join('');

  const list = state.transactions.filter(t => ledgerFilter === 'all' ? true : (ledgerFilter === 'transfer' ? t.kind === 'transfer' : (t.accountId === ledgerFilter || t.fromAccountId === ledgerFilter || t.toAccountId === ledgerFilter)));
  document.getElementById('ledgerCountBadge').textContent = `(${list.length})`;
  document.getElementById('ledgerChevron').style.transform = ledgerCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
  const wrap = document.getElementById('ledgerListWrap');
  wrap.classList.toggle('hidden', ledgerCollapsed);
  wrap.innerHTML = list.slice(0, 120).map(t => {
    if (t.kind === 'transfer') {
      const fr = state.accounts.find(a => a.id === t.fromAccountId), to = state.accounts.find(a => a.id === t.toAccountId);
      return `<div class="row-between" style="padding:12px 0;"><div style="min-width:0;"><div class="text-sm font-medium truncate">⇄ ${t.merchant}</div><div class="text-2xs text-muted">${t.date.slice(5)} · ${getAccLabel(fr)} → ${getAccLabel(to)}</div></div><div class="row-center" style="flex-shrink:0;"><span class="text-2xs text-muted" style="padding:2px 8px; border-radius:999px; background-color:var(--bg-subtle);">不计消费</span><span class="text-sm font-semibold tabular-nums">¥${t.amount.toFixed(0)}</span><button onclick="deleteTx('${t.id}')" class="text-xs text-muted">✕</button></div></div>`;
    }
    const acc = state.accounts.find(a => a.id === t.accountId);
    const f = FEELINGS.find(x => x.id === t.feeling) || FEELINGS[0];
    return `<div class="row-between" style="padding:12px 0;"><div style="min-width:0;"><div class="text-sm font-medium truncate">${t.merchant}</div><div class="row-center text-2xs text-muted" style="gap:5px; margin-top:2px;"><span>${t.date.slice(5)} · ${getAccLabel(acc)}</span><button onclick="cycleTxCategory('${t.id}')" style="padding:1px 6px; border-radius:6px; background-color:var(--bg-subtle); color:var(--text-sub);">${t.category || '其他'}</button></div></div><div class="row-center" style="flex-shrink:0;"><button onclick="cycleTxFeeling('${t.id}')" class="text-2xs font-medium" style="padding:3px 8px; border-radius:999px; background-color:${f.bg}; color:${f.color};">${f.label}</button><span class="text-sm font-semibold tabular-nums" style="min-width:54px; text-align:right;">-¥${t.amount.toFixed(0)}</span><button onclick="deleteTx('${t.id}')" class="text-xs text-muted">✕</button></div></div>`;
  }).join('') || `<div class="text-xs text-muted" style="text-align:center; padding:28px 0;">暂无记录</div>`;
}
function toggleTxCollapse() { ledgerCollapsed = !ledgerCollapsed; renderLedger(); }
function cycleTxFeeling(id) { const t = state.transactions.find(x => x.id === id); if (!t) return; t.feeling = FEELINGS[(FEELINGS.findIndex(x => x.id === t.feeling) + 1) % FEELINGS.length].id; saveState(); renderAll(); }
function cycleTxCategory(id) { const t = state.transactions.find(x => x.id === id); if (!t) return; const idx = ALL_CATEGORIES.indexOf(t.category || '其他'); t.category = ALL_CATEGORIES[(idx + 1) % ALL_CATEGORIES.length]; saveState(); renderAll(); showToast(`分类已改为「${t.category}」`); }
function deleteTx(id) { state.transactions = state.transactions.filter(t => t.id !== id); saveState(); renderAll(); }

// ==================== REPORTS & CUSTOM TIMELINE PIE CHART ====================
let piePreset = '1y';
const PIE_COLORS = ['#6F6392', '#528069', '#C2735C', '#B7863D', '#6C8EA4', '#A87CA0', '#8E879E'];

function setPiePreset(preset) {
  piePreset = preset;
  const customBox = document.getElementById('pieCustomRange');
  if (customBox) {
    customBox.classList.toggle('hidden', preset !== 'custom');
    if (preset === 'custom') {
      const sEl = document.getElementById('pieStartDate');
      const eEl = document.getElementById('pieEndDate');
      if (!sEl.value) sEl.value = shiftDaysISO(-90);
      if (!eEl.value) eEl.value = getTodayISO();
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
  let end = today;
  if (piePreset === '3m') start = shiftDaysISO(-90);
  else if (piePreset === '1y') start = shiftDaysISO(-365);
  else if (piePreset === 'custom') {
    start = document.getElementById('pieStartDate')?.value || shiftDaysISO(-90);
    end = document.getElementById('pieEndDate')?.value || today;
  }

  const expenses = state.transactions.filter(t => {
    if (t.kind !== 'expense') return false;
    const d = (t.date || '').slice(0, 10);
    return d >= start && d <= end;
  });

  const box = document.getElementById('categoryPieContainer');
  if (!box) return;
  const total = expenses.reduce((s, t) => s + Number(t.amount || 0), 0);
  if (total <= 0) {
    box.innerHTML = `<div class="text-xs text-muted" style="padding:20px 0;">该时间段（${start} ~ ${end}）暂无支出记录</div>`;
    return;
  }

  const catMap = {};
  expenses.forEach(t => {
    const k = t.category || '其他';
    catMap[k] = (catMap[k] || 0) + Number(t.amount || 0);
  });
  const slices = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

  // Pure SVG Donut Pie Chart
  const r = 56, cx = 74, cy = 74, circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = slices.map(([cat, val], idx) => {
    const frac = val / total;
    const len = frac * circ;
    const color = PIE_COLORS[idx % PIE_COLORS.length];
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="20" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
    offset += len;
    return seg;
  }).join('');

  const svg = `
    <svg viewBox="0 0 148 148" width="148" height="148" style="flex-shrink:0;">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--bg-subtle)" stroke-width="20"/>
      ${arcs}
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="11" fill="var(--text-muted)">总支出</text>
      <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text-main)">¥${Math.round(total).toLocaleString('zh-CN')}</text>
    </svg>
  `;

  const legend = `
    <div class="stack-sm" style="flex:1; min-width:170px;">
      ${slices.map(([cat, val], idx) => {
        const pct = Math.round((val / total) * 100);
        const color = PIE_COLORS[idx % PIE_COLORS.length];
        return `
          <div class="row-between text-xs">
            <span class="row-center" style="gap:7px;">
              <i style="width:9px; height:9px; border-radius:999px; background-color:${color}; display:inline-block;"></i>
              <span>${cat}</span>
            </span>
            <span class="tabular-nums font-medium">¥${Math.round(val).toLocaleString('zh-CN')} <span class="text-muted">(${pct}%)</span></span>
          </div>
        `;
      }).join('')}
    </div>
  `;

  box.innerHTML = svg + legend;
}

function switchReportMode(mode) { reportMode = mode; document.getElementById('report-month').classList.toggle('hidden', mode !== 'month'); document.getElementById('report-year').classList.toggle('hidden', mode !== 'year'); renderReports(); }
function setReflection(txId, val) {
  const t = state.transactions.find(x => x.id === txId); if (!t) return;
  t.reflection = val;
  if (val === 'worth') { pendingGuardPrompt = null; showToast('✨ 已收入《年度最值 TOP 3》候选池'); }
  else if (val === 'ok') { pendingGuardPrompt = null; showToast('已归档为中性消费'); }
  else { pendingGuardPrompt = { category: t.category }; showToast('已计入吃灰账单'); }
  saveState(); renderReports(); renderLedger();
}
function enableCategoryGuard(cat) {
  const th = Number(state.guardThreshold || 150);
  if (!state.learnedRules.guardCategories.some(g => g.category === cat)) state.learnedRules.guardCategories.push({ category: cat, threshold: th });
  pendingGuardPrompt = null; saveState(); renderReports(); renderMemoryChips(); showToast(`已开启：「${cat}」超过总阈值 ¥${th} 时轻提醒`);
}

function renderReports() {
  const bM = document.getElementById('repBtnMonth'), bY = document.getElementById('repBtnYear');
  bM.style.backgroundColor = reportMode === 'month' ? 'var(--accent-lavender-soft)' : 'transparent'; bM.style.color = reportMode === 'month' ? 'var(--accent-lavender)' : 'var(--text-sub)';
  bY.style.backgroundColor = reportMode === 'year' ? 'var(--accent-lavender-soft)' : 'transparent'; bY.style.color = reportMode === 'year' ? 'var(--accent-lavender)' : 'var(--text-sub)';
  renderCategoryPie();

  const th = Number(state.guardThreshold || 150);
  const refBody = document.getElementById('reflectionBody');
  if (pendingGuardPrompt) {
    refBody.innerHTML = `<div class="subtle-row stack-sm text-xs" style="background-color:var(--accent-amber-soft); border-color:var(--accent-amber);"><div>下次买「${pendingGuardPrompt.category}」超过总阈值 ¥${th} 时，让小幽灵轻轻提醒你一下吗？</div><div class="row-center"><button onclick="enableCategoryGuard('${pendingGuardPrompt.category}')" class="btn-primary btn-tactile" style="padding:6px 12px; font-size:12px; background-color:var(--accent-amber);">好的，开启</button><button onclick="pendingGuardPrompt=null; renderReports()" class="text-xs text-sub">不用了</button></div></div>`;
  } else {
    const pendingRef = state.transactions.find(t => t.kind === 'expense' && t.feeling !== 'essential' && t.amount >= th && !t.reflection);
    if (pendingRef) {
      refBody.innerHTML = `<div class="subtle-row stack-sm text-xs"><div>这笔 <strong>「${pendingRef.merchant} · ¥${pendingRef.amount.toFixed(0)}」</strong>，回头看觉得值吗？</div><div class="grid-3-fixed"><button onclick="setReflection('${pendingRef.id}','worth')" class="btn-tactile" style="padding:8px; border-radius:12px; background-color:var(--accent-sage-soft); color:var(--accent-sage); font-weight:500;">超值</button><button onclick="setReflection('${pendingRef.id}','ok')" class="btn-tactile" style="padding:8px; border-radius:12px; background-color:var(--bg-card); color:var(--text-sub);">一般般</button><button onclick="setReflection('${pendingRef.id}','dust')" class="btn-tactile" style="padding:8px; border-radius:12px; background-color:var(--accent-warm-soft); color:var(--accent-warm); font-weight:500;">有点吃灰</button></div></div>`;
    } else {
      const dustSum = state.transactions.filter(t => t.reflection === 'dust').reduce((s, t) => s + t.amount, 0);
      refBody.innerHTML = `<div class="row-between text-xs text-sub"><span>近期 ≥¥${th} 非刚需已回看完毕 ✓（累计吃灰 ¥${dustSum.toFixed(0)}）</span><button onclick="switchTab('settings')" style="color:var(--accent-lavender); text-decoration:underline dotted; flex-shrink:0;">改总阈值</button></div>`;
    }
  }

  const m = getMetrics();
  const expenses = state.transactions.filter(t => t.kind === 'expense');
  const spent = Math.max(1, m.spentTotal);
  const { skin } = resolveActiveGhostSkin();
  document.getElementById('monthGhostArt').innerHTML = getGhostSVG(skin, 64);
  document.getElementById('monthVerdict').textContent = `本月变动支出 ¥${m.spentTotal.toFixed(0)}，存钱罐已锁 ¥${state.savingsGoal}。`;
  document.getElementById('monthFixedRatio').textContent = `固定刚需占基线 ${((m.fixedTotal / Math.max(1, state.baselineIncome)) * 100).toFixed(0)}%`;

  document.getElementById('monthEmotionBars').innerHTML = FEELINGS.map(fl => {
    const val = expenses.filter(t => t.feeling === fl.id).reduce((s, t) => s + t.amount, 0);
    const pct = expenses.length ? Math.round((val / spent) * 100) : 0;
    return `<div class="stack-sm" style="gap:4px;"><div class="row-between text-xs"><span>${fl.label}</span><span class="tabular-nums">¥${val.toFixed(0)} <span class="text-muted">(${pct}%)</span></span></div><div class="bar-track"><div class="bar-fill" style="width:${pct}%; background-color:${fl.color};"></div></div></div>`;
  }).join('');

  renderStorySlide();
}

function renderStorySlide() {
  document.querySelectorAll('.story-seg').forEach((seg, i) => seg.style.backgroundColor = i <= storyIdx ? 'var(--accent-lavender)' : 'var(--border-hairline)');
  document.getElementById('storyPageIndicator').textContent = `${storyIdx + 1} / 4`;
  document.getElementById('btnPrevStory').style.opacity = storyIdx === 0 ? '0.35' : '1';
  document.getElementById('btnNextStory').textContent = storyIdx === 3 ? '再看一遍 ↺' : '下一页 →';
  const body = document.getElementById('storySlideBody');
  const expenses = state.transactions.filter(t => t.kind === 'expense');
  if (storyIdx === 0) {
    body.innerHTML = `<div style="display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px;"><div class="text-xs" style="color:var(--accent-sage); letter-spacing:0.1em;">年度消费人格</div>${getGhostSVG('hat_smile', 124)}<div style="font-size:22px; font-weight:600;">清醒的续命咖啡党</div><div class="text-xs text-sub" style="max-width:260px; line-height:1.6;">按计划锁住存款，剩下的安心买快乐。</div></div>`;
  } else if (storyIdx === 1) {
    const totalSpent = expenses.reduce((s, t) => s + t.amount, 0);
    body.innerHTML = `<div style="text-align:center;" class="stack-md"><div class="text-xs text-muted">累计已记录支出</div><div class="hero-num tabular-nums" style="color:var(--accent-lavender);">¥${totalSpent.toFixed(0)}</div><div class="text-xs text-sub">共 ${expenses.length} 笔真实记录 · 每月计划存 ¥${state.savingsGoal}</div></div>`;
  } else if (storyIdx === 2) {
    const worth = expenses.filter(t => t.reflection === 'worth' || t.feeling === 'happy').slice(0, 3);
    const dust = expenses.filter(t => t.reflection === 'dust');
    const mk = (arr, emp) => arr.length ? arr.map(t => `<div class="row-between text-xs" style="padding:5px 0;"><span>${t.merchant}</span><span class="font-medium tabular-nums">¥${t.amount.toFixed(0)}</span></div>`).join('') : `<div class="text-xs text-muted" style="padding:6px 0;">${emp}</div>`;
    body.innerHTML = `<div class="stack-md"><div class="text-sm font-semibold" style="text-align:center;">回看 · 最值 vs 吃灰</div><div class="subtle-row"><div class="text-xs font-medium" style="color:var(--accent-sage); margin-bottom:4px;">回看依然超值</div>${mk(worth, '暂无记录')}</div><div class="subtle-row"><div class="text-xs font-medium" style="color:var(--accent-warm); margin-bottom:4px;">回看有点吃灰</div>${mk(dust, '暂未标记吃灰')}</div></div>`;
  } else {
    body.innerHTML = `<div style="display:flex; flex-direction:column; align-items:center; text-align:center; gap:14px;">${getGhostSVG(resolveActiveGhostSkin().skin, 118)}<div style="font-size:20px; font-weight:600;">愿你轻松把账算清</div><div class="text-xs text-sub" style="max-width:260px; line-height:1.6;">记账不是为了苛责自己，<br/>而是让你能安心为真正喜欢的东西买单。</div></div>`;
  }
}
function nextStory() { storyIdx = (storyIdx + 1) % 4; renderStorySlide(); }
function prevStory() { if (storyIdx > 0) { storyIdx--; renderStorySlide(); } }
let touchStartX = 0;
function storyTouchStart(e) { touchStartX = e.changedTouches[0].screenX; }
function storyTouchEnd(e) { const dx = e.changedTouches[0].screenX - touchStartX; if (dx < -40) nextStory(); else if (dx > 40) prevStory(); }

// ==================== SETTINGS ====================
function renderSettings() {
  document.getElementById('setBaselineInput').value = state.baselineIncome;
  document.getElementById('setSavingsInput').value = state.savingsGoal;
  document.getElementById('setPaydayInput').value = state.payday;
  document.getElementById('setGuardThresholdInput').value = state.guardThreshold || 150;

  document.getElementById('settingsAccountList').innerHTML = state.accounts.map(a => `
    <div class="subtle-row row-between text-xs">
      <label class="row-center" style="cursor:pointer; min-width:0;">
        <input type="checkbox" ${a.enabled ? 'checked' : ''} onchange="toggleAccountEnabled('${a.id}')" style="accent-color:#6F6392;" />
        <span class="font-medium truncate">${getAccLabel(a)}</span>
        <span class="text-2xs text-muted">${a.type === 'credit' ? `信用卡·${a.dueDay || 22}号还` : '流动'}</span>
      </label>
      <div class="row-center" style="gap:6px; flex-shrink:0;">
        ${a.enabled ? `<button onclick="state.defaultAccountId='${a.id}'; saveState(); renderAll();" class="text-2xs" style="padding:3px 8px; border-radius:999px; background-color:${state.defaultAccountId === a.id ? 'var(--accent-sage-soft)' : 'transparent'}; color:${state.defaultAccountId === a.id ? 'var(--accent-sage)' : 'var(--text-muted)'};">${state.defaultAccountId === a.id ? '默认 ✓' : '设默认'}</button>` : ''}
        <button onclick="openEditAccountModal('${a.id}')" class="text-2xs" style="padding:3px 8px; border-radius:8px; background-color:var(--bg-card); color:var(--accent-lavender);">编辑</button>
        <button onclick="deleteAccountFromSettings('${a.id}')" class="text-xs" style="color:var(--accent-warm); opacity:0.65;">✕</button>
      </div>
    </div>
  `).join('');

  const fixedM = state.fixedBills.reduce((s, b) => s + getFixedMonthlyCost(b), 0);
  document.getElementById('settingsFixedMonthly').textContent = `¥${Math.round(fixedM)}/月`;
  document.getElementById('settingsFixedList').innerHTML = state.fixedBills.map(b => `
    <div class="subtle-row row-between text-xs" style="padding:10px 12px;">
      <span>${b.name} <span class="text-muted">(${b.cycle === 'yearly' ? `年费¥${b.amount}÷12` : `¥${b.amount}`})</span></span>
      <button onclick="state.fixedBills=state.fixedBills.filter(x=>x.id!=='${b.id}'); saveState(); renderAll();" class="text-muted">✕</button>
    </div>
  `).join('') || `<div class="text-xs text-muted">暂无固定刚需</div>`;
}

function updateSettingsBasic() {
  const b = parseFloat(document.getElementById('setBaselineInput').value);
  const s = parseFloat(document.getElementById('setSavingsInput').value);
  const p = parseInt(document.getElementById('setPaydayInput').value);
  const g = parseFloat(document.getElementById('setGuardThresholdInput').value);
  if (b > 0) state.baselineIncome = b;
  if (!isNaN(s) && s >= 0) state.savingsGoal = s;
  if (p >= 1 && p <= 31) state.payday = p;
  if (g >= 10) state.guardThreshold = g;
  saveState(); renderAll(); showToast('设置已保存');
}
function toggleAccountEnabled(id) {
  const acc = state.accounts.find(a => a.id === id);
  if (acc.enabled && state.accounts.filter(a => a.enabled).length <= 1) { showToast('至少保留 1 个账户'); renderSettings(); return; }
  acc.enabled = !acc.enabled;
  if (state.defaultAccountId === id && !acc.enabled) state.defaultAccountId = state.accounts.find(a => a.enabled).id;
  saveState(); renderAll();
}
function addAccountFromSettings() {
  const name = document.getElementById('addAccName').value.trim();
  const last4 = document.getElementById('addAccLast4').value.replace(/\D/g, '').slice(0, 4);
  const type = document.getElementById('addAccType').value;
  if (!name) { showToast('请填写账户名称'); return; }
  state.accounts.push({ id: 'acc_' + Date.now(), name, last4, type, enabled: true, initialBalance: 0, initialDebt: 0, dueDay: type === 'credit' ? 22 : null, bindNote: '', verifiedAt: null });
  if (last4 && !state.learnedRules.selfCardLast4s.includes(last4)) state.learnedRules.selfCardLast4s.push(last4);
  document.getElementById('addAccName').value = ''; document.getElementById('addAccLast4').value = '';
  saveState(); renderAll(); showToast('账户已添加');
}
function deleteAccountFromSettings(id) {
  if (state.accounts.length <= 1) { showToast('至少保留 1 个账户'); return; }
  state.accounts = state.accounts.filter(a => a.id !== id);
  if (!state.accounts.some(a => a.enabled)) state.accounts[0].enabled = true;
  if (state.defaultAccountId === id) state.defaultAccountId = state.accounts.find(a => a.enabled).id;
  saveState(); renderAll(); showToast('已删除该账户');
}
function addFixedFromSettings() {
  const name = document.getElementById('addFixName').value.trim();
  const amount = parseFloat(document.getElementById('addFixAmt').value);
  const cycle = document.getElementById('addFixCycle').value;
  if (!name || !amount || amount <= 0) return;
  state.fixedBills.push({ id: 'f_' + Date.now(), name, amount, utilityReserve: 0, cycle, dueDay: null, paidThisMonth: false });
  document.getElementById('addFixName').value = ''; document.getElementById('addFixAmt').value = '';
  saveState(); renderAll(); showToast('已添加固定刚需');
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

renderAll();
