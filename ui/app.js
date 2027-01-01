/* ============================================================
   xixiの待办清单 · 应用逻辑
   数据通过 window.pywebview.api 与桌面壳通信；
   在普通浏览器中打开时自动降级为 localStorage，方便调试。
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 状态 ---------- */
  var todos = [];
  var filter = 'all';           // 状态筛选
  var editingId = null;
  var composePriority = 'medium';
  var composeRepeat = 'none';
  var editPriority = 'medium';
  var toastTimer = null;
  var toastHideTimer = null;
  var dragId = null;
  // 只有刚添加的条目才播下落进场。以前靠「DOM 里没有这个 id」判断，
  // 从空列表（比如「已完成」）切回有内容的筛选时整列表都会重播一遍，像刷新。
  var enterIds = {};
  var leavingIds = {};
  // 分项：选中大项后回车默认创建它的子项；completingIds 用于勾选动画期间防重复点击
  var activeParentId = '';
  var completingIds = {};
  // 卡片视图状态（与手机端一致：星标 / 计划 / 已完成）
  var cardTab = 'star';
  var cardSelCat = '';
  var cardPlan = 'week';
  var cardAnchor = new Date();
  var cardSelDay = '';
  // ★分类定义：顺序与配色与手机端 CardView.kt / TodoDialogs.kt 完全一致
  var DEFAULT_CATEGORIES = [
    { name: '收集箱', color: '#4B82DC' },
    { name: '自媒体', color: '#F39942' },
    { name: '工作', color: '#D64BD6' },
    { name: '看书', color: '#4C97A8' },
    { name: '电影', color: '#4CCB78' },
    { name: '购物', color: '#B98F6C' },
    { name: '生活', color: '#6BA8E8' },
    { name: '学习', color: '#9B8CE8' }
  ];
  var CATEGORY_SWATCHES = ['#4B82DC','#F39942','#D64BD6','#4C97A8','#4CCB78','#B98F6C','#6BA8E8','#9B8CE8','#E86FA0','#F0A44B'];
  function normalizeCategories(raw) {
    if (!Array.isArray(raw)) return null;
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (!c || typeof c.name !== 'string' || !c.name.trim()) continue;
      var name = c.name.trim().slice(0, 12);
      var color = typeof c.color === 'string' ? c.color.trim() : '';
      if (!/^#[0-9A-Fa-f]{6}$/.test(color)) continue;
      if (out.some(function (x) { return x.name === name; })) continue;
      out.push({ name: name, color: color });
    }
    return out.length ? out : null;
  }
  function loadCategories() {
    try {
      var norm = normalizeCategories(JSON.parse(localGet('categories_v1') || 'null'));
      if (norm) return norm;
    } catch (e) {}
    return DEFAULT_CATEGORIES.map(function (c) { return { name: c.name, color: c.color }; });
  }
  /** 分类定义以 Python 侧 categories.json 为真源；localStorage 仅作浏览器调试缓存。 */
  function saveCategories(list) {
    var norm = normalizeCategories(list) || DEFAULT_CATEGORIES.map(function (c) {
      return { name: c.name, color: c.color };
    });
    try { localStorage.setItem('categories_v1', JSON.stringify(norm)); } catch (e) {}
    callApi('save_categories', JSON.stringify(norm)).then(function (ok) {
      if (ok === false) toast('分类保存失败');
    }).catch(function () { toast('分类保存失败'); });
  }
  /** 云端/后端分类变更后刷新界面（下拉框、卡片胶囊、分类管理、设置计数）。 */
  function applyCategories(list) {
    var norm = normalizeCategories(list);
    if (!norm) return;
    var same = norm.length === CATEGORIES.length && norm.every(function (c, i) {
      return CATEGORIES[i] && CATEGORIES[i].name === c.name && CATEGORIES[i].color === c.color;
    });
    CATEGORIES = norm;
    if (cardSelCat && !CATEGORIES.some(function (c) { return c.name === cardSelCat; })) cardSelCat = '';
    try { localStorage.setItem('categories_v1', JSON.stringify(norm)); } catch (e) {}
    if (same) return;
    fillCategorySelects();
    render();
    renderSettings();
    if (el.catMask && !el.catMask.hidden) renderCatManager();
  }
  function loadCategoriesFromApi() {
    return callApi('load_categories').then(function (raw) {
      if (!raw) return;
      try { applyCategories(JSON.parse(raw)); } catch (e) {}
    }).catch(function () {});
  }
  var CATEGORIES = loadCategories();
  var DAY_COLORS = ['#9B8CE8', '#4C97A8', '#F39942', '#4C97A8', '#E86FA0', '#F39942', '#F0A44B'];
  var WEEK_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  /* ---------- DOM ---------- */
  var $ = function (id) { return document.getElementById(id); };

  var el = {
    list: $('todoList'),
    empty: $('emptyState'),
    emptyTitle: $('emptyTitle'),
    celebrateCanvas: $('celebrateCanvas'),
    ctxMenu: $('ctxMenu'),
    ctxPin: $('ctxPin'),
    inputText: $('inputText'),
    inputDate: $('inputDate'),
    inputRepeat: $('inputRepeat'),
    repeatField: $('repeatField'),
    addBtn: $('addBtn'),
    parentHint: $('parentHint'),
    parentHintText: $('parentHintText'),
    parentHintClear: $('parentHintClear'),
    clearDate: $('clearDate'),
    prioritySeg: $('prioritySeg'),
    parseHint: $('parseHint'),
    modalMask: $('modalMask'),
    modalClose: $('modalClose'),
    editText: $('editText'),
    editDate: $('editDate'),
    editTime: $('editTime'),
    editRepeat: $('editRepeat'),
    editNote: $('editNote'),
    editPrioritySeg: $('editPrioritySeg'),
    editSave: $('editSave'),
    editDelete: $('editDelete'),
    toast: $('toast'),
    todayLabel: $('todayLabel'),
    heroTitle: $('heroTitle'),
    heroSub: $('heroSub'),
    progressPct: $('progressPct'),
    progressFill: $('progressFill'),
    progressNote: $('progressNote'),
    countAll: $('countAll'),
    countToday: $('countToday'),
    countPending: $('countPending'),
    countOverdue: $('countOverdue'),
    countDone: $('countDone'),
    clearDoneBtn: $('clearDoneBtn'),
    /* 窗口 / 迷你模式 */
    btnSettings: $('btnSettings'),
    btnSettingsMini: $('btnSettingsMini'),
    btnQuickAdd: $('btnQuickAdd'),
    composer: document.querySelector('.composer'),
    setAutoStart: $('setAutoStart'),
    setCollapse: $('setCollapse'),
    setAutoCollapse: $('setAutoCollapse'),
    closeSeg: $('setCloseAction'),
    menuQuit: $('menuQuit'),
    menuBackup: $('menuBackup'),
    menuRestore: $('menuRestore'),
    syncUrl: $('syncUrl'),
    syncUser: $('syncUser'),
    syncPass: $('syncPass'),
    syncSave: $('syncSave'),
    syncTest: $('syncTest'),
    syncDown: $('syncDown'),
    syncUp: $('syncUp'),
    syncStatus: $('syncStatus'),
    menuClearDone: $('menuClearDone'),
    menuUpdate: $('menuUpdate'),
    menuChangelog: $('menuChangelog'),
    updateLabel: $('updateLabel'),
    appVersion: $('appVersion'),
    dlgMask: $('dlgMask'),
    dlgTitle: $('dlgTitle'),
    dlgDesc: $('dlgDesc'),
    dlgInput: $('dlgInput'),
    dlgOk: $('dlgOk'),
    dlgCancel: $('dlgCancel'),
    /* 应用内更新 */
    updMask: $('updMask'),
    updTitle: $('updTitle'),
    updNotes: $('updNotes'),
    updBar: $('updBar'),
    updFill: $('updFill'),
    updPct: $('updPct'),
    updSize: $('updSize'),
    updHint: $('updHint'),
    updOk: $('updOk'),
    updCancel: $('updCancel'),
    logMask: $('logMask'),
    logBody: $('logBody'),
    logClose: $('logClose'),
    resizeGrip: $('resizeGrip'),
    settingsPanel: $('settingsPanel'),
    setBack: $('setBack'),
    setName: $('setName'),
    setNameSave: $('setNameSave'),
    setSnap: $('setSnap'),
    setTop: $('setTop'),
    setHideTaskbar: $('setHideTaskbar'),
    sizeSeg: $('setSize'),
    setCount: $('setCount'),
    collapsedMark: $('collapsedMark'),
    btnPin: $('btnPin'),
    btnMode: $('btnMode'),
    btnMin: $('btnMin'),
    btnClose: $('btnClose'),
    miniCount: $('miniCount'),
    miniFill: $('miniFill'),
    miniStat: $('miniStat'),
    undoBar: $('undoBar'),
    undoText: $('undoText'),
    undoBtn: $('undoBtn'),
    undoFill: $('undoFill'),
    chips: $('filterChips'),
    cardChips: $('cardChips'),
    emptySub: $('emptySub'),
    navCard: $('navCard'),
    navNormal: $('navNormal'),
    inputCategory: $('inputCategory'),
    subAddBtn: $('subAddBtn'),
    subMask: $('subMask'),
    subClose: $('subClose'),
    subCancel: $('subCancel'),
    subSave: $('subSave'),
    subParent: $('subParent'),
    subText: $('subText'),
    editCategory: $('editCategory'),
    categoryField: $('categoryField'),
    editCategoryField: $('editCategoryField'),
    setCardView: $('setCardView'),
    setCategoryOn: $('setCategoryOn'),
    menuCategories: $('menuCategories'),
    catMask: $('catMask'), catClose: $('catClose'), catList: $('catList'),
    catForm: $('catForm'), catFormTitle: $('catFormTitle'), catName: $('catName'),
    catColors: $('catColors'), catCancel: $('catCancel'), catSave: $('catSave'),
    catAdd: $('catAdd'), catDone: $('catDone')
  };

  /* ---------- 桌面桥接 ---------- */
  function bridge() {
    return (window.pywebview && window.pywebview.api) ? window.pywebview.api : null;
  }

  function callApi(name, arg) {
    var a = bridge();
    if (!a || typeof a[name] !== 'function') return Promise.resolve(null);
    try {
      // 支持多参数：传数组时展开调用（如 resize_window(w, h)）
      var r;
      if (arg === undefined) r = a[name]();
      else if (Object.prototype.toString.call(arg) === '[object Array]') r = a[name].apply(a, arg);
      else r = a[name](arg);
      return (r && typeof r.then === 'function') ? r : Promise.resolve(r);
    } catch (e) { return Promise.resolve(null); }
  }

  var saveWarnedAt = 0;

  function warnSaveFailure() {
    // 操作频繁，15 秒内只提醒一次，别把提示条刷屏
    var now = Date.now();
    if (now - saveWarnedAt < 15000) return;
    saveWarnedAt = now;
    toast('保存失败！请检查磁盘空间或安全软件');
  }

  function save() {
    var payload = JSON.stringify(todos);
    var a = bridge();
    if (a && typeof a.save_todos === 'function') {
      try {
        var r = a.save_todos(payload);
        if (r && typeof r.then === 'function') {
          return r.then(function (ok) {
            // pywebview 把 Python 的 False 原样传回来；以前只看 .catch，
            // 写盘失败返回 False 时界面一点反应都没有，用户以为存上了
            if (ok === false) warnSaveFailure();
            return ok;
          }).catch(function () {
            warnSaveFailure();
            return false;
          });
        }
        if (r === false) warnSaveFailure();
        return Promise.resolve(r);
      } catch (e) {
        warnSaveFailure();
        return Promise.resolve(false);
      }
    }
    try { localStorage.setItem('todos', payload); } catch (e) { warnSaveFailure(); }
    return Promise.resolve(true);
  }

  /** 关窗前先让待办写盘：以前 save() 和 close_window 两个请求并发发出，
      进程一退，最后那次保存可能还没落地。桥接卡住时也不能把关闭按钮弄死。 */
  function flushAndClose() {
    var done = false;
    var finish = function () {
      if (done) return;
      done = true;
      callApi('close_window');
    };
    try { save().then(finish, finish); } catch (e) { finish(); }
    setTimeout(finish, 1500);
  }

  function parseJson(raw) {
    if (!raw) return null;
    try {
      var p = (typeof raw === 'string') ? JSON.parse(raw) : raw;
      if (Array.isArray(p)) return p;
    } catch (e) { /* ignore */ }
    return null;
  }

  function localGet(key) {
    try { return parseJson(localStorage.getItem(key)) || []; } catch (e) { return []; }
  }

  function loadKey(apiName, lsKey) {
    return new Promise(function (resolve) {
      var a = bridge();
      // 没有桥接 = 浏览器调试模式，才用 localStorage。
      if (!a || typeof a[apiName] !== 'function') { resolve(localGet(lsKey)); return; }
      var settled = false;
      function done(v) { if (!settled) { settled = true; resolve(v); } }
      // ★有桥接时读失败必须给 null，不能拿 localStorage 兜底（2026-12-07）：
      //   桌面版 save() 只写 Python，localStorage 永远是空数组。以前这里一失败
      //   就返回 []，启动竞态里最后一次 boot 用它把已经加载好的几十条刷成空 ——
      //   用户看到「重启 exe 数据没了」，其实磁盘和云端都还在。
      function failed() { done(null); }
      try {
        var r = a[apiName]();
        if (r && typeof r.then === 'function') {
          r.then(function (raw) {
            var parsed = parseJson(raw);
            done(Array.isArray(parsed) ? parsed : null);
          }).catch(failed);
          return;
        }
        var parsedSync = parseJson(r);
        done(Array.isArray(parsedSync) ? parsedSync : null);
      } catch (e) { failed(); }
      // 1200ms 对 pywebview 首次桥接太紧：慢一点就误判失败。
      // 失败不再拿空数据刷界面，所以这里放宽到 4 秒。
      setTimeout(failed, 4000);
    });
  }

  function load() {
    return loadKey('load_todos', 'todos').then(function (list) {
      return { todos: list };
    });
  }

  /* ---------- 日期与周期工具 ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function fmtDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function parseDate(s) {
    return new Date(s + 'T00:00:00');
  }

  function nowHM() {
    var d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    var a = parseDate(dateStr);
    var b = parseDate(todayStr());
    return Math.round((a - b) / 86400000);
  }

  function isOverdue(t) {
    if (t.done || !t.due) return false;
    var d = daysUntil(t.due);
    return d !== null && d < 0;
  }

  function formatDue(dateStr) {
    var d = daysUntil(dateStr);
    if (d === null) return '';
    if (d < 0) return '逾期 ' + Math.abs(d) + ' 天';
    if (d === 0) return '今天';
    if (d === 1) return '明天';
    if (d === 2) return '后天';
    if (d <= 7) return d + ' 天后';
    var parts = dateStr.split('-');
    return parseInt(parts[1], 10) + '月' + parseInt(parts[2], 10) + '日';
  }

  var PRIO_TEXT = { high: '高', medium: '中', low: '低' };
  var PRIO_ORDER = { high: 0, medium: 1, low: 2 };

  var REPEAT_TEXT = {
    none: '', daily: '每天', weekday: '工作日',
    weekly: '每周', monthly: '每月', yearly: '每年'
  };

  /* ---------- 重复任务：推进到下一个周期 ---------- */

  function addPeriod(d, repeat) {
    var r = new Date(d.getTime());
    switch (repeat) {
      case 'daily':
        r.setDate(r.getDate() + 1);
        break;
      case 'weekday':
        do { r.setDate(r.getDate() + 1); } while (r.getDay() === 0 || r.getDay() === 6);
        break;
      case 'weekly':
        r.setDate(r.getDate() + 7);
        break;
      case 'monthly': {
        var day = r.getDate();
        r.setDate(1);
        r.setMonth(r.getMonth() + 1);
        var last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
        r.setDate(Math.min(day, last));
        break;
      }
      case 'yearly': {
        var dd = r.getDate();
        r.setDate(1);
        r.setFullYear(r.getFullYear() + 1);
        var lastY = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
        r.setDate(Math.min(dd, lastY));
        break;
      }
      default:
        r.setDate(r.getDate() + 1);
    }
    return r;
  }

  function nextDueDate(dueStr, repeat) {
    if (!repeat || repeat === 'none') return dueStr;
    // 没有截止日期时以今天为基准
    var base = dueStr ? parseDate(dueStr) : parseDate(todayStr());
    var today = parseDate(todayStr());

    // 先推进至少一个周期（保证始终向前）
    base = addPeriod(base, repeat);
    if (base >= today) return fmtDate(base);

    // 若仍在过去，按周期整数倍一次追上今天，避免逐日循环几千次
    if (repeat === 'daily') {
      var days = Math.ceil((today - base) / 86400000);
      if (days > 0) base.setDate(base.getDate() + days);
    } else if (repeat === 'weekly') {
      var weeks = Math.ceil((today - base) / (7 * 86400000));
      if (weeks > 0) base.setDate(base.getDate() + weeks * 7);
    } else {
      // 工作日/每月/每年：月份与星期依赖具体历法，只能逐步推，但给足上限
      var guard = 0;
      while (base < today && guard < 3000) {
        base = addPeriod(base, repeat);
        guard++;
      }
    }
    return fmtDate(base);
  }

  /* ---------- 快速添加语法解析 ----------
     支持：!高 !中 !低   #分组   今天/明天/后天/大后天/下周X/周X
           M月D日  M-D  M/D   H点 / H点M分 / H:MM
           每天/每日 每周 每月 每年 工作日
     解析成功的关键词会从标题里移除，剩余文字作为标题。 */

  var WEEK_MAP = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };

  // 关键词后的合法边界：空格、数字、行尾、中文等非 ASCII 字符、或语法符号。
  // 中文用户基本不加空格（「明天9点开会」），所以边界要放宽到中文字符。
  var BOUND = '(?=[\\s\\d]|$|[!#]|[^\\x00-\\x7F])';

  function parseQuickInput(raw) {
    var text = ' ' + raw + ' ';
    var out = { title: '', priority: '', due: '', time: '', repeat: '', category: '' };

    // 0) 快速语法分类 #工作（只认已知分类，长名字优先）
    if (typeof CATEGORIES !== 'undefined' && CATEGORIES && CATEGORIES.length) {
      var catNames = CATEGORIES.map(function (c) { return c.name; })
        .filter(function (n) { return n && String(n).trim(); })
        .map(function (n) { return String(n).trim(); })
        .sort(function (a, b) { return b.length - a.length; });
      for (var ci = 0; ci < catNames.length; ci++) {
        var esc = catNames[ci].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        var catRe = new RegExp('\\s#' + esc + '(?=\\s|$)', 'g');
        if (catRe.test(text)) {
          out.category = catNames[ci];
          text = text.replace(catRe, ' ');
          break;
        }
      }
    }

    // 1) 优先级
    text = text.replace(new RegExp('\\s!([高中低hml])' + BOUND, 'g'), function (_, k) {
      out.priority = (k === '高' || k === 'h') ? 'high'
        : (k === '低' || k === 'l') ? 'low' : 'medium';
      return ' ';
    });

    // 2) 重复
    text = text.replace(new RegExp('\\s(每天|每日)' + BOUND, 'g'), function () { out.repeat = 'daily'; return ' '; });
    text = text.replace(new RegExp('\\s每个?工作日' + BOUND, 'g'), function () { out.repeat = 'weekday'; return ' '; });
    text = text.replace(new RegExp('\\s(每周|每星期)' + BOUND, 'g'), function () { out.repeat = 'weekly'; return ' '; });
    text = text.replace(new RegExp('\\s每月' + BOUND, 'g'), function () { out.repeat = 'monthly'; return ' '; });
    text = text.replace(new RegExp('\\s每年' + BOUND, 'g'), function () { out.repeat = 'yearly'; return ' '; });

    // 4) 日期（必须先于时间解析：日期被替换成空格后，时间才有分隔符可用）
    var today = new Date();
    var matched = false;

    if (!matched) {
      text = text.replace(new RegExp('\\s(大后天)' + BOUND, 'g'), function () {
        var d = new Date(today); d.setDate(d.getDate() + 3);
        out.due = fmtDate(d); matched = true; return ' ';
      });
    }
    if (!matched) {
      text = text.replace(new RegExp('\\s(后天)' + BOUND, 'g'), function () {
        var d = new Date(today); d.setDate(d.getDate() + 2);
        out.due = fmtDate(d); matched = true; return ' ';
      });
    }
    if (!matched) {
      text = text.replace(new RegExp('\\s(明天|明日)' + BOUND, 'g'), function () {
        var d = new Date(today); d.setDate(d.getDate() + 1);
        out.due = fmtDate(d); matched = true; return ' ';
      });
    }
    if (!matched) {
      text = text.replace(new RegExp('\\s(今天|今日)' + BOUND, 'g'), function () {
        out.due = fmtDate(today); matched = true; return ' ';
      });
    }

    // 下周X / 本周X / 周X
    if (!matched) {
      text = text.replace(new RegExp('\\s(下|本|这)?(?:周|星期)([一二三四五六日天])' + BOUND, 'g'),
        function (_, which, w) {
          var target = WEEK_MAP[w];
          if (target === undefined) return arguments[0];
          var d = new Date(today);
          var cur = d.getDay();
          if (which === '下') {
            // 「下周X」= 下一个自然周里的那天。以前是「最近的周X + 7」，
            // 本周那天已经过了就会多跳一周：周二说「下周一」被算成 13 天后。
            var dowCur = (cur + 6) % 7;      // 周一=0 … 周日=6
            var dowTgt = (target + 6) % 7;
            d.setDate(d.getDate() - dowCur + 7 + dowTgt);
          } else {
            // 本周（含今天）里最近的那天；已经过了就顺延到下周
            d.setDate(d.getDate() + (target - cur + 7) % 7);
          }
          out.due = fmtDate(d); matched = true;
          return ' ';
        });
    }

    // M月D日 / M月D号
    if (!matched) {
      text = text.replace(new RegExp('\\s(\\d{1,2})月(\\d{1,2})[日号]?' + BOUND, 'g'), function (_, m, d) {
        var mm = parseInt(m, 10), dd = parseInt(d, 10);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return arguments[0];
        var y = today.getFullYear();
        var cand = new Date(y, mm - 1, dd);
        if (cand < new Date(y, today.getMonth(), today.getDate())) cand.setFullYear(y + 1);
        out.due = fmtDate(cand); matched = true;
        return ' ';
      });
    }

    // M-D / M/D
    if (!matched) {
      text = text.replace(new RegExp('\\s(\\d{1,2})[-/](\\d{1,2})' + BOUND, 'g'), function (_, m, d) {
        var mm = parseInt(m, 10), dd = parseInt(d, 10);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return arguments[0];
        var y = today.getFullYear();
        var cand = new Date(y, mm - 1, dd);
        if (cand < new Date(y, today.getMonth(), today.getDate())) cand.setFullYear(y + 1);
        out.due = fmtDate(cand); matched = true;
        return ' ';
      });
    }

    // 5) 时间（日期已让出空格）
    text = text.replace(/\s(\d{1,2})[:：](\d{2})(?=[\s]|$|[^\x00-\x7F])/g, function (_, h, m) {
      var hh = parseInt(h, 10);
      var mm = parseInt(m, 10);
      // 分钟也要校验：以前只挡小时，写「9:99」会原样变成一个非法时间
      if (hh > 23 || mm > 59) return arguments[0];
      out.time = pad(hh) + ':' + pad(mm);
      return ' ';
    });
    text = text.replace(/\s(\d{1,2})点(半|\d{1,2}分?)?(?=[\s]|$|[^\x00-\x7F])/g, function (_, h, rest) {
      var hh = parseInt(h, 10);
      if (hh > 23) return arguments[0];
      var mm = 0;
      if (rest === '半') mm = 30;
      else if (rest) {
        var n = parseInt(rest, 10);
        if (!isNaN(n) && n >= 0 && n < 60) mm = n;
      }
      out.time = pad(hh) + ':' + pad(mm);
      return ' ';
    });

    out.title = text.replace(/\s+/g, ' ').trim();
    return out;
  }

  /* ---------- 渲染 ---------- */
  function sortTodos(list) {
    // 置顶在前 → 未完成在前 → 手动顺序（拖拽过）→ 优先级 → 截止日期 → 创建时间
    return list.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      if (a.done !== b.done) return a.done ? 1 : -1;
      var oa = (typeof a.order === 'number') ? a.order : Infinity;
      var ob = (typeof b.order === 'number') ? b.order : Infinity;
      if (oa !== ob) return oa - ob;
      var pa = PRIO_ORDER[a.priority] === undefined ? 1 : PRIO_ORDER[a.priority];
      var pb = PRIO_ORDER[b.priority] === undefined ? 1 : PRIO_ORDER[b.priority];
      if (pa !== pb) return pa - pb;
      if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
      if (a.due) return -1;
      if (b.due) return 1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  function visibleTodos() {
    var t = todayStr();
    var out;
    switch (filter) {
      case 'today':
        out = todos.filter(function (x) { return !x.done && x.due === t; });
        break;
      case 'pending':
        out = todos.filter(function (x) { return !x.done; });
        break;
      case 'overdue':
        out = todos.filter(isOverdue);
        break;
      case 'done':
        out = todos.filter(function (x) { return x.done; });
        break;
      default:
        out = todos.slice();
    }
    return sortTodos(out);
  }

  var FILTER_TITLE = {
    all: '全部待办', today: '今天的待办', pending: '未完成',
    overdue: '已逾期', done: '已完成'
  };

  function heroTitleText() {
    return FILTER_TITLE[filter];
  }


  /* ============================================================
     卡片视图（2026-12-25）：与手机端同一套布局语言，任务行 100% 复用 buildItem，
     原勾选/置顶/编辑/删除事件委托全部生效。
     ============================================================ */
  function catColor(name) {
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].name === name) return CATEGORIES[i].color;
    }
    return (CATEGORIES[0] || DEFAULT_CATEGORIES[0]).color;
  }
  function todoCat(t) {
    return winState.category_on ? (t.category || (CATEGORIES[0] || DEFAULT_CATEGORIES[0]).name) : '';
  }
  function addDays(base, n) {
    var d = new Date(base.getTime());
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function cgroupNode(title, color, rightText, items, addAttr, moreAttr, moreText, pillTitle) {
    var li = document.createElement('li');
    li.className = 'cgroup';
    li.setAttribute('style', '--cc:' + color);

    var head = document.createElement('div');
    head.className = 'cgroup-head';
    // 与手机端 CardHeader 一致：分类名是椭圆胶囊横条（彩色文字 + 淡色胶囊底），
    // 不再是通栏长方形色块里的纯文字
    var t = document.createElement('span');
    t.className = 'cg-title-pill' + (pillTitle ? ' is-month' : '');
    t.textContent = title;
    head.appendChild(t);
    if (rightText) {
      var n = document.createElement('span');
      n.className = 'cgn';
      n.textContent = rightText;
      head.appendChild(n);
    }
    if (addAttr) {
      var add = document.createElement('button');
      add.className = 'cg-add';
      add.type = 'button';
      add.textContent = '+';
      add.title = '添加待办';
      add.setAttribute('data-cadd', addAttr);
      head.appendChild(add);
    }
    li.appendChild(head);

    var ul = document.createElement('ul');
    ul.className = 'cgroup-list';
    // 卡片视图各页统一展开分项：大项下方紧跟其分项行，可直接勾选完成框
    if (items.some(function (t) { return t.parentId; })) {
      items.forEach(function (task) { ul.appendChild(buildItem(task)); });
    } else {
      var byParent = {};
      todos.forEach(function (x) {
        if (x.parentId) (byParent[x.parentId] = byParent[x.parentId] || []).push(x);
      });
      items.forEach(function (task) {
        ul.appendChild(buildItem(task));
        (byParent[task.id] || []).forEach(function (k) { ul.appendChild(buildItem(k)); });
      });
    }
    li.appendChild(ul);

    if (moreAttr) {
      var more = document.createElement('button');
      more.className = 'cgroup-more';
      more.type = 'button';
      more.textContent = moreText || '点开查看';
      more.setAttribute('data-copen', moreAttr);
      li.appendChild(more);
    }
    return li;
  }

  function cardBar(inner) {
    var li = document.createElement('li');
    li.className = 'cbar';
    li.innerHTML = inner;
    return li;
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function catChipsNode() {
    var h = '<div class="cat-chips">';
    CATEGORIES.forEach(function (c) {
      var on = cardSelCat === c.name;
      // 分类名由用户自定义（且可云端同步）：必须转义，含引号/尖括号时不能破坏 DOM
      var safe = escHtml(c.name);
      h += '<button type="button" class="cat-chip' + (on ? ' is-active' : '')
        + '" style="--cc:' + c.color + '" data-cat="' + safe + '">'
        + '<span class="cat-dot"></span>' + safe + '</button>';
    });
    h += '</div>';
    return cardBar(h);
  }

  function renderStarCards(frag) {
    // 分类被删除后清掉残留筛选态，避免停在空分类上
    if (cardSelCat && !CATEGORIES.some(function (c) { return c.name === cardSelCat; })) cardSelCat = '';
    if (winState.category_on) frag.appendChild(catChipsNode());
    var grid = document.createElement('li');
    grid.className = 'cgrid';
    grid.setAttribute('role', 'presentation');
    // 卡片视图各页也展开分项（大项带 ↳ 进度，分组列表紧跟分项行）
    var active = todos.filter(function (t) { return !t.done && !t.parentId; });
    var cats = CATEGORIES;

    if (winState.category_on && cardSelCat
        && CATEGORIES.some(function (c) { return c.name === cardSelCat; })) {
      // 筛选态：单卡铺满宽度，逐条显示
      var list = active.filter(function (t) { return todoCat(t) === cardSelCat; });
      var doneCnt = todos.filter(function (t) { return todoCat(t) === cardSelCat && t.done; }).length;
      var c = cgroupNode(cardSelCat, catColor(cardSelCat), (list.length) + '/' + (list.length + doneCnt),
        list, cardSelCat, '', '');
      c.style.gridColumn = '1 / -1';
      grid.appendChild(c);
    } else if (winState.category_on) {
      // 两列贪心分列：按估算高度把分类放到较矮的一列
      var cols = [[], []];
      var heights = [0, 0];
      var counts = {};
      cats.forEach(function (x) {
        counts[x.name] = active.filter(function (t) { return todoCat(t) === x.name; }).length;
      });
      cats.forEach(function (x) {
        var cnt = counts[x.name];
        var est = cnt === 0 ? 46 : 36 + Math.min(cnt, 6) * 48 + 34;
        var target = heights[0] <= heights[1] ? 0 : 1;
        cols[target].push(x);
        heights[target] += est + 12;
      });
      cols.forEach(function (col) {
        var wrap = document.createElement('div');
        col.forEach(function (x) {
          var list = active.filter(function (t) { return todoCat(t) === x.name; });
          var doneCnt = todos.filter(function (t) { return todoCat(t) === x.name && t.done; }).length;
          wrap.appendChild(cgroupNode(x.name, x.color, list.length + '/' + (list.length + doneCnt) + ' >',
            list.slice(0, 6), x.name,
            list.length > 6 ? x.name : '',
            list.length > 6 ? '还有 ' + (list.length - 6) + ' 项 · 点开筛选' : ''));
        });
        grid.appendChild(wrap);
      });
    } else {
      // 分类关闭：星标 / 其他待办
      var pinned = active.filter(function (t) { return t.pinned; });
      var others = active.filter(function (t) { return !t.pinned; });
      grid.appendChild(cgroupNode('星标', '#2f6bff', pinned.length + ' 项', pinned, '', '', ''));
      grid.appendChild(cgroupNode('其他待办', '#4B82DC', others.length + ' 项', others, '', '', ''));
    }
    frag.appendChild(grid);
    if (!active.length && !cardSelCat) {
      frag.appendChild(cardBar('<div style="padding:14px 4px;color:var(--ink-3);font-size:12px">还没有待办，在上方输入第一条吧</div>'));
    }
  }

  function renderPlanCards(frag) {
    var seg = '<div class="plan-seg">';
    [['week', '周'], ['month', '月'], ['year', '年'], ['all', '全部']].forEach(function (p) {
      seg += '<button type="button" data-plan="' + p[0] + '" class="' + (cardPlan === p[0] ? 'is-active' : '') + '">' + p[1] + '</button>';
    });
    seg += '</div>';
    var title = '', sub = '';
    if (cardPlan === 'week') {
      var mon = new Date(cardAnchor.getTime());
      mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
      var sun = new Date(mon.getTime()); sun.setDate(sun.getDate() + 6);
      title = (mon.getMonth() + 1) + '月' + mon.getDate() + '日–' + (sun.getMonth() + 1) + '月' + sun.getDate() + '日';
      sub = mon.getFullYear() + '年';
    } else if (cardPlan === 'month') {
      title = cardAnchor.getFullYear() + '年' + (cardAnchor.getMonth() + 1) + '月';
    } else if (cardPlan === 'year') {
      title = cardAnchor.getFullYear() + '年';
    } else {
      title = '全部待办';
    }
    var nav = cardPlan === 'all' ? '' :
      '<button type="button" data-shift="-1" title="上一页">‹</button>' +
      '<button type="button" data-shift="0" title="回到今天">' + (cardPlan === 'year' ? '今年' : '今天') + '</button>' +
      '<button type="button" data-shift="1" title="下一页">›</button>';
    frag.appendChild(cardBar('<div class="plan-head"><span class="plan-title">' + title + '</span>'
      + '<span class="plan-sub">' + sub + '</span>' + seg
      + '<span class="plan-nav">' + nav + '</span></div>'));

    var grid = document.createElement('li');
    grid.className = 'cgrid';
    grid.setAttribute('role', 'presentation');
    var t = todayStr();

    if (cardPlan === 'week') {
      var mon2 = new Date(cardAnchor.getTime());
      mon2.setDate(mon2.getDate() - ((mon2.getDay() + 6) % 7));
      var week = document.createElement('div');
      week.className = 'cgroup';
      week.style.gridColumn = '1 / -1';
      for (var i = 0; i < 7; i++) {
        var d = new Date(mon2.getTime()); d.setDate(d.getDate() + i);
        var ds = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
        var dayRoots = todos.filter(function (x) { return x.due === ds && !x.parentId; });
        var row = document.createElement('div');
        row.className = 'cweek-row' + (ds === t ? ' is-today' : '');
        row.setAttribute('style', '--cc:' + DAY_COLORS[i]);
        row.innerHTML = '<span class="cweek-day">' + WEEK_NAMES[i] + '</span>'
          + '<span class="cweek-date">' + d.getDate() + '日</span>'
          + (dayRoots.length ? '<span class="cweek-date">' + dayRoots.length + ' 项</span>' : '');
        var ul = document.createElement('ul');
        ul.className = 'cweek-list';
        dayRoots.slice(0, 3).forEach(function (x) {
          ul.appendChild(buildItem(x));
          todos.filter(function (k) { return k.parentId === x.id; })
            .forEach(function (k) { ul.appendChild(buildItem(k)); });
        });
        row.appendChild(ul);
        if (dayRoots.length > 3) {
          var more = document.createElement('button');
          more.type = 'button'; more.className = 'cweek-add'; more.textContent = '›';
          more.title = '还有 ' + (dayRoots.length - 3) + ' 项';
          more.setAttribute('data-cday', ds);
          row.appendChild(more);
        }
        var add = document.createElement('button');
        add.type = 'button'; add.className = 'cweek-add'; add.textContent = '+';
        add.setAttribute('data-cadd', ds);
        row.appendChild(add);
        week.appendChild(row);
      }
      grid.appendChild(week);
    } else if (cardPlan === 'month') {
      var y = cardAnchor.getFullYear(), m = cardAnchor.getMonth();
      var first = new Date(y, m, 1);
      var leading = (first.getDay() + 6) % 7;
      var days = new Date(y, m + 1, 0).getDate();
      var total = Math.ceil((leading + days) / 7) * 7;
      var byDate = {};
      todos.forEach(function (x) { if (x.due) (byDate[x.due] = byDate[x.due] || []).push(x); });
      var cal = document.createElement('div');
      cal.className = 'cgroup cmonth-grid';
      cal.style.gridColumn = '1 / -1';
      WEEK_NAMES.forEach(function (w) {
        var wd = document.createElement('div'); wd.className = 'cmonth-wd'; wd.textContent = w; cal.appendChild(wd);
      });
      for (var k = 0; k < total; k++) {
        var dd = new Date(y, m, 1 - leading + k);
        var dstr = dd.getFullYear() + '-' + pad(dd.getMonth() + 1) + '-' + pad(dd.getDate());
        var cell = document.createElement('div');
        cell.className = 'cmonth-cell' + (dd.getMonth() !== m ? ' is-out' : '')
          + (dstr === cardSelDay ? ' is-sel' : '');
        cell.setAttribute('data-cday', dstr);
        var num = document.createElement('div');
        num.className = 'cmonth-day'; num.textContent = dd.getDate();
        cell.appendChild(num);
        var list = byDate[dstr] || [];
        if (list.length) {
          var dots = document.createElement('div'); dots.className = 'cmonth-dots';
          list.slice(0, 3).forEach(function (x) {
            var dot = document.createElement('span'); dot.className = 'cmonth-dot';
            dot.style.background = catColor(todoCat(x));
            dots.appendChild(dot);
          });
          cell.appendChild(dots);
        }
        cal.appendChild(cell);
      }
      grid.appendChild(cal);
      var ds2 = cardSelDay || t;
      var dayList = byDate[ds2] || [];
      var dayCard = cgroupNode(ds2.slice(5).replace('-', '月') + '日', '#2f6bff', dayList.length + ' 项',
        dayList, ds2, '', '');
      dayCard.style.gridColumn = '1 / -1';
      grid.appendChild(dayCard);
    } else if (cardPlan === 'year') {
      var yy = cardAnchor.getFullYear();
      var byMonth = {};
      todos.forEach(function (x) {
        if (x.due && x.due.slice(0, 4) === String(yy)) {
          var mm = x.due.slice(5, 7);
          (byMonth[mm] = byMonth[mm] || []).push(x);
        }
      });
      // ★按估算高度贪心分列，消除空月份卡下方的大片空白
      var colHeights = [0, 0];
      var colMonths = [[], []];
      for (var mo = 1; mo <= 12; mo++) {
        var key = pad(mo);
        var cnt = (byMonth[key] || []).length;
        var est = cnt === 0 ? 44 : 44 + Math.min(cnt, 2) * 56 + (cnt > 2 ? 18 : 0);
        var target = colHeights[0] <= colHeights[1] ? 0 : 1;
        colMonths[target].push(mo);
        colHeights[target] += est + 10;
      }
      colMonths.forEach(function (months) {
        var wrap = document.createElement('div');
        months.forEach(function (mo) {
          var key2 = pad(mo);
          var list2 = byMonth[key2] || [];
          var card = cgroupNode(mo + '月', DAY_COLORS[(mo - 1) % 7], list2.length + ' 项',
            list2.slice(0, 2), yy + '-' + key2 + '-01', '', '', true);
          // ★只给卡头挂下钻属性，避免点任务行时被 closest 误命中
          var head = card.querySelector('.cgroup-head');
          if (head) head.setAttribute('data-cmonth', mo);
          wrap.appendChild(card);
        });
        grid.appendChild(wrap);
      });
    } else {
      var undated = todos.filter(function (x) { return !x.due; });
      var dated = todos.filter(function (x) { return !!x.due; });
      var c1 = cgroupNode('未设日期', '#4B82DC', undated.length + ' 项', undated, '', '', '');
      var c2 = cgroupNode('按日期', '#4C97A8', dated.length + ' 项', dated, '', '', '');
      grid.appendChild(c1); grid.appendChild(c2);
    }
    frag.appendChild(grid);
  }

  function renderDoneCards(frag) {
    var done = todos.filter(function (t) { return t.done && !t.parentId; });
    var grid = document.createElement('li');
    grid.className = 'cgrid';
    var c = cgroupNode('已完成', '#35c08a', done.length + ' 项', done, '', '', '');
    c.style.gridColumn = '1 / -1';
    grid.appendChild(c);
    // 父项仍在进行中、但分项已完成的也要可见，避免完成页漏掉分项
    var doneKids = todos.filter(function (t) {
      if (!t.done || !t.parentId) return false;
      var p = todos.find(function (x) { return x.id === t.parentId; });
      return !p || !p.done;
    });
    if (doneKids.length) {
      var kc = cgroupNode('已完成分项', '#35c08a', doneKids.length + ' 项', doneKids, '', '', '');
      kc.style.gridColumn = '1 / -1';
      grid.appendChild(kc);
    }
    frag.appendChild(grid);
    if (!done.length) {
      frag.appendChild(cardBar('<div style="padding:14px 4px;color:var(--ink-3);font-size:12px">还没有已完成的事项</div>'));
    }
  }

  /** 小窗下侧栏隐藏：卡片视图改用顶部三段胶囊切页，普通视图用筛选胶囊 */
  function syncMiniTabs() {
    var on = !!winState.card_view;
    var mini = isMiniMode();
    if (el.chips) el.chips.hidden = on || !mini;
    if (el.cardChips) el.cardChips.hidden = !(on && mini);
  }

  function applyViewMode() {
    var on = !!winState.card_view;
    document.body.classList.toggle('card-view', on);
    if (el.navCard) el.navCard.hidden = !on;
    if (el.navNormal) el.navNormal.hidden = on;
    if (el.categoryField) el.categoryField.hidden = !winState.category_on;
    if (el.editCategoryField) el.editCategoryField.hidden = !winState.category_on;
    syncMiniTabs();
    syncNavActive();
    if (typeof render === 'function') render();
  }

  function selectCardTab(next) {
    if (next === cardTab) return;
    cardTab = next;
    cardSelCat = '';
    render();
    scrollListTop();
  }

  function renderCardView() {
    var frag = document.createDocumentFragment();
    var titles = { star: '星标', plan: '计划', done: '已完成' };
    if (el.heroTitle) el.heroTitle.textContent = titles[cardTab] || '星标';
    if (el.heroSub) {
      el.heroSub.textContent = cardTab === 'done'
        ? todos.filter(function (x) { return x.done; }).length + ' 项已完成'
        : todos.filter(function (x) { return !x.done; }).length + ' 项未完成';
    }
    if (cardTab === 'plan') renderPlanCards(frag);
    else if (cardTab === 'done') renderDoneCards(frag);
    else renderStarCards(frag);
    el.list.innerHTML = '';
    el.list.appendChild(frag);
    el.empty.hidden = true;
    el.list.style.display = '';
    updateStats(todos.slice());
    syncNavActive();
  }

  /* 卡片视图事件委托（侧栏三段 + 小窗三段胶囊共用） */
  [el.navCard, el.cardChips].forEach(function (root) {
    if (!root) return;
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cardtab]');
      if (!b) return;
      selectCardTab(b.getAttribute('data-cardtab'));
    });
  });
  if (el.list) {
    el.list.addEventListener('click', function (e) {
      var cat = e.target.closest('[data-cat]');
      if (cat) {
        var name = cat.getAttribute('data-cat');
        cardSelCat = cardSelCat === name ? '' : name;
        render(); scrollListTop(); return;
      }
      var plan = e.target.closest('[data-plan]');
      if (plan) {
        cardPlan = plan.getAttribute('data-plan');
        if (cardPlan === 'month') {
          cardSelDay = cardAnchor.getFullYear() + '-' + pad(cardAnchor.getMonth() + 1) + '-' + pad(cardAnchor.getDate());
        }
        render(); scrollListTop(); return;
      }
      var shift = e.target.closest('[data-shift]');
      if (shift) {
        var v = Number(shift.getAttribute('data-shift'));
        if (v === 0) { cardAnchor = new Date(); cardSelDay = todayStr(); }
        else if (cardPlan === 'week') cardAnchor.setDate(cardAnchor.getDate() + v * 7);
        else if (cardPlan === 'month') {
          cardAnchor.setMonth(cardAnchor.getMonth() + v);
          cardSelDay = cardAnchor.getFullYear() + '-' + pad(cardAnchor.getMonth() + 1) + '-' + pad(Math.min(cardAnchor.getDate(), new Date(cardAnchor.getFullYear(), cardAnchor.getMonth() + 1, 0).getDate()));
        } else if (cardPlan === 'year') cardAnchor.setFullYear(cardAnchor.getFullYear() + v);
        render(); scrollListTop(); return;
      }
      // ★卡片视图同样支持行内操作：勾选、点大项主体选中后回车加子项、+子项、置顶、编辑、删除
      if (winState.card_view && handleTodoItemClick(e)) return;
      var cadd = e.target.closest('[data-cadd]');
      if (cadd) {
        var val = cadd.getAttribute('data-cadd');
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          el.inputDate.value = val;
          syncDateField();
        } else if (el.inputCategory) {
          el.inputCategory.value = val;
        }
        if (isMiniMode()) openComposer();
        el.inputText.focus();
        return;
      }
      var cday = e.target.closest('[data-cday]');
      if (cday) {
        cardSelDay = cday.getAttribute('data-cday');
        var p = cardSelDay.split('-');
        cardAnchor = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
        render(); return;
      }
      var cmonth = e.target.closest('[data-cmonth]');
      if (cmonth && !e.target.closest('.todo-item')) {
        var mm = Number(cmonth.getAttribute('data-cmonth'));
        cardPlan = 'month';
        cardAnchor = new Date(cardAnchor.getFullYear(), mm - 1, 1);
        cardSelDay = todayStr().slice(0, 7) === cardAnchor.getFullYear() + '-' + pad(mm) ? todayStr()
          : cardAnchor.getFullYear() + '-' + pad(mm) + '-01';
        render(); scrollListTop(); return;
      }
    });
  }

  var wasAllDone = false;
  function render(opts) {
    if (winState.card_view) { renderCardView(); return; }
    // 分项紧跟在大项下方显示，不单独出现在顶层；排序跟随大项
    var rawList = visibleTodos();
    var byParent = {};
    rawList.forEach(function (t) {
      if (!t.parentId) return;
      (byParent[t.parentId] = byParent[t.parentId] || []).push(t);
    });
    var list = [];
    rawList.forEach(function (t) {
      if (t.parentId) return;
      list.push(t);
      var kids = byParent[t.id] || [];
      kids.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
      kids.forEach(function (k) { list.push(k); });
    });
    // 切筛选时列表整个换一批，没有「同一条从哪滑到哪」可言，
    // 省掉前后两轮 getBoundingClientRect（100 条就是 200 次读布局）
    var doFlip = !(opts && opts.skipFlip);

    // 渲染前记下每一项在屏幕上的位置：
    //  · 只有真正新加的条目才播「下落进场」，否则每次勾选、置顶都让整列表重播动画，
    //    看着像在抖；
    //  · 老条目位置变了就做一次 FLIP 位移动画（先瞬移到旧位置，再滑回新位置），
    //    置顶、拖动排序、勾选后换位都是滑过去而不是瞬间跳。
    var before = new Map();
    if (doFlip) {
      for (var i = 0; i < el.list.children.length; i++) {
        var old = el.list.children[i];
        before.set(old.getAttribute('data-id'), old.getBoundingClientRect().top);
      }
    }

    // 先在文档片段里把所有节点建好，再一次性挂到 DOM。
    // 以前每 appendChild 一条就触发一次布局，100 条要重排 100 次。
    var frag = document.createDocumentFragment();
    list.forEach(function (t) {
      var li = buildItem(t);
      if (enterIds[t.id]) {
        li.classList.add('is-enter');
        delete enterIds[t.id];
      }
      frag.appendChild(li);
    });
    el.list.innerHTML = '';
    el.list.appendChild(frag);

    el.empty.hidden = list.length > 0;
    var allDone = todos.length > 0 && todos.every(function (x) { return x.done; });
    // 「未完成 / 今天」筛选下全做完才会一片空白，此时给庆祝画面与今日完成数
    var celebrate = allDone && (filter === 'pending' || filter === 'today');
    el.empty.classList.toggle('is-celebrate', celebrate);
    if (el.emptyTitle) el.emptyTitle.textContent = celebrate ? '全部完成，太棒了！' : '这里空空如也';
    if (el.emptySub) {
      if (celebrate) {
        var todayN = todos.filter(function (x) {
          if (!x.done) return false;
          if (!x.doneAt) return true;
          return new Date(x.doneAt).toDateString() === new Date().toDateString();
        }).length;
        el.emptySub.textContent = '今日已完成 ' + todayN + ' 项 · 点右下角 ＋ 继续记点什么';
      } else {
        el.emptySub.textContent = isMiniMode()
          ? '点右下角 ＋ 写下第一条待办吧'
          : '在上方输入框写下第一条待办吧';
      }
    }
    if (celebrate && !wasAllDone && !prefersReducedMotion()) playCelebrate();
    wasAllDone = celebrate;
    el.list.style.display = list.length ? '' : 'none';

    if (doFlip) flipIn(before);
    updateStats(list);
  }

  /** 全部完成时的轻量礼花：纯 Canvas 覆盖层，不拦截点击，约 1.2 秒淡出 */
  function playCelebrate() {
    var cv = el.celebrateCanvas;
    if (!cv || !cv.parentElement) return;
    var host = cv.parentElement;
    var w = host.clientWidth, h = host.clientHeight;
    if (w <= 0 || h <= 0) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = w * dpr; cv.height = h * dpr;
    cv.hidden = false;
    var ctx = cv.getContext('2d');
    if (!ctx) { cv.hidden = true; return; }
    ctx.scale(dpr, dpr);
    var colors = ['#2f6bff', '#35c08a', '#f5a524', '#ff5a5f', '#8b5cf6'];
    var parts = [];
    for (var i = 0; i < 42; i++) {
      parts.push({
        x: w * (0.3 + Math.random() * 0.4), y: h * 0.72,
        vx: (Math.random() - 0.5) * 260, vy: -160 - Math.random() * 220,
        r: 2 + Math.random() * 2.5, c: colors[i % colors.length], rot: Math.random() * 6.28
      });
    }
    var start = performance.now();
    function frame(now) {
      var t = (now - start) / 1000;
      ctx.clearRect(0, 0, w, h);
      if (t > 1.25) { cv.hidden = true; return; }
      parts.forEach(function (p) {
        p.vy += 460 * 0.016;
        p.x += p.vx * 0.016;
        p.y += p.vy * 0.016;
        p.rot += 0.05;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - t / 1.25) * 0.85;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
        ctx.restore();
      });
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function flipIn(before) {
    if (!before.size) return;
    var nodes = el.list.children;

    // 阶段一：只读布局。读一行就写一行样式的话，下一次读 getBoundingClientRect
    // 会逼浏览器把刚才那次写立刻重排一遍 —— 100 条就是 100 次强制同步布局，
    // 勾选一条任务掉帧的主要来源。这里先把位移量全算出来。
    var moves = [];
    for (var i = 0; i < nodes.length; i++) {
      var node0 = nodes[i];
      var prevTop = before.get(node0.getAttribute('data-id'));
      if (prevTop === undefined) continue;
      var dy0 = prevTop - node0.getBoundingClientRect().top;
      if (Math.abs(dy0) >= 1) moves.push([node0, dy0]);
    }
    if (!moves.length) return;

    // 阶段二：只写样式，浏览器一次布局就能吃完
    for (var m = 0; m < moves.length; m++) {
      var n = moves[m][0];
      var dy = moves[m][1];
      n.style.transition = 'none';
      n.style.transform = 'translateY(' + dy.toFixed(2) + 'px)';
      (function (node) {
        // 连续两次 render（比如连点勾选）会各自排一组补间。
        // 用序号认领：先前一次的清理定时器发现序号变了就什么都不做，
        // 否则它会把后一次正在跑的 transition 清掉，动画当场断在半路。
        var seq = String((Number(node.dataset.flipSeq) || 0) + 1);
        node.dataset.flipSeq = seq;
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            if (node.dataset.flipSeq !== seq) return;
            // 只改 transform，其它过渡（背景、阴影）保留，hover 不因此卡住
            node.style.transition = 'transform 0.3s var(--ease), '
              + 'background 0.22s var(--ease), box-shadow 0.22s var(--ease), opacity 0.3s var(--ease)';
            node.style.transform = 'translateY(0)';
            setTimeout(function () {
              if (node.dataset.flipSeq !== seq) return;
              node.style.transition = '';
              node.style.transform = '';
            }, 340);
          });
        });
      })(n);
    }
  }

  function tag(cls, text) {
    var s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  }

  function buildItem(t) {
    var li = document.createElement('li');
    li.className = 'todo-item' + (t.done ? ' is-done' : '')
      + (isOverdue(t) ? ' is-overdue' : '') + (t.pinned ? ' is-pinned' : '')
      + (t.parentId ? ' is-subtask' : '')
      + (!t.parentId && activeParentId === t.id ? ' is-parent-active' : '');
    li.setAttribute('data-id', t.id);
    li.setAttribute('draggable', 'true');

    // 拖拽把手
    var handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.title = '拖动排序';
    handle.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>';

    // 勾选框
    var btn = document.createElement('button');
    btn.className = 'check' + (t.done ? ' is-checked' : '');
    btn.title = t.done ? '标记为未完成' : (t.repeat && t.repeat !== 'none' ? '完成并滚到下一次' : '标记为完成');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.6 4.6L19 7.2"/></svg>';

    // 主体
    var main = document.createElement('div');
    main.className = 'todo-main';

    var title = document.createElement('div');
    title.className = 'todo-title';
    title.textContent = t.title;
    main.appendChild(title);

    if (t.note) {
      var note = document.createElement('div');
      note.className = 'todo-note';
      note.textContent = t.note;
      main.appendChild(note);
    }

    // ★分项只显示任务标题：时间、优先级、重复等继承自大项，不在分项行重复展示
    if (!t.parentId) {
      var meta = document.createElement('div');
      meta.className = 'todo-meta';

      var pt = document.createElement('span');
      pt.className = 'tag tag-' + (t.priority || 'medium');
      // 迷你卡片窄，只显示「高/中/低」；完整模式补上「优先级」
      pt.innerHTML = '<span>' + PRIO_TEXT[t.priority || 'medium'] + '</span>' +
                     '<span class="prio-full">优先级</span>';
      meta.appendChild(pt);

      if (t.due) {
        var diff = daysUntil(t.due);
        var dt = tag('tag tag-date' + (diff === 0 ? ' is-today' : '') + (isOverdue(t) ? ' tag-overdue' : ''),
          formatDue(t.due) + (t.time ? ' ' + t.time : ''));
        meta.appendChild(dt);
      } else if (t.time) {
        meta.appendChild(tag('tag tag-date', t.time));
      }

      if (t.repeat && t.repeat !== 'none') {
        var rt = tag('tag tag-repeat', '↻ ' + REPEAT_TEXT[t.repeat]);
        meta.appendChild(rt);
      }

      // 大项显示分项进度「↳ 2/3」，点主体即可选中并回车追加分项
      if (!t.parentId) {
        var kids = todos.filter(function (x) { return x.parentId === t.id; });
        if (kids.length) {
          var doneKids = kids.filter(function (x) { return x.done; }).length;
          meta.appendChild(tag('tag tag-subtask-count', '↳ ' + doneKids + '/' + kids.length));
        }
      }

      main.appendChild(meta);
    }

    // 操作
    var acts = document.createElement('div');
    acts.className = 'todo-actions';

    var pinBtn = document.createElement('button');
    pinBtn.className = 'icon-btn pin-btn' + (t.pinned ? ' is-pinned' : '');
    pinBtn.title = t.pinned ? '取消置顶' : '置顶这条';
    pinBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 3.5h5"/><path d="M10.6 3.5v5.3L7.9 11.2v1.6h8.2v-1.6l-2.7-2.4V3.5"/><path d="M12 12.8v7.7"/></svg>';

    var editBtn = document.createElement('button');
    editBtn.className = 'icon-btn edit-btn';
    editBtn.title = '编辑';
    editBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 4.6l3.9 3.9M4.5 19.5l.9-3.9L16 5a1.8 1.8 0 012.5 0l.5.5a1.8 1.8 0 010 2.5L8.4 18.6l-3.9.9z"/></svg>';

    var delBtn = document.createElement('button');
    delBtn.className = 'icon-btn del-btn danger';
    delBtn.title = '删除';
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5.4A1.4 1.4 0 0110.9 4h2.2a1.4 1.4 0 011.4 1.4V7M6.5 7l.8 12a1.6 1.6 0 001.6 1.5h6.2a1.6 1.6 0 001.6-1.5L17.5 7"/></svg>';

    // 大项：明确的「+分项」按钮（点一下进入为该大项添加分项的模式）
    if (!t.parentId && !t.done) {
      var subBtn = document.createElement('button');
      subBtn.className = 'icon-btn sub-btn';
      subBtn.title = '添加分项';
      subBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6v6a3 3 0 003 3h10"/><path d="M14 12l3 3-3 3"/><path d="M20 4v4M18 6h4"/></svg>';
      acts.appendChild(subBtn);
    }

    acts.appendChild(pinBtn);
    acts.appendChild(editBtn);
    acts.appendChild(delBtn);

    li.appendChild(handle);
    li.appendChild(btn);
    li.appendChild(main);
    li.appendChild(acts);

    return li;
  }

  function itemOf(target) {
    return target && target.closest ? target.closest('.todo-item') : null;
  }
  function dropTarget(e) {
    var li = itemOf(e.target);
    if (!li || !dragId || dragId === li.getAttribute('data-id')) return null;
    return li;
  }

  /** 行内操作：普通视图与卡片视图共用（勾选 / 选大项做分项 / 加子项 / 置顶 / 编辑 / 删除）
   *  ★必须在顶层：卡片视图的点击委托在 bindListDelegates 之外也会调用它；
   *  以前定义在 bindListDelegates 内部，卡片视图一点就 ReferenceError，整页按钮全失效。 */
  function handleTodoItemClick(e) {
    var li = itemOf(e.target);
    if (!li) return false;
    var id = li.getAttribute('data-id');
    if (e.target.closest('.check')) { toggle(id); return true; }
    if (e.target.closest('.todo-main')) {
      var t = findTodo(id);
      // 点击大项主体：选中它，之后回车默认创建分项；再点或 Esc 取消
      if (t && !t.parentId && !t.done) {
        activeParentId = activeParentId === id ? '' : id;
        syncParentHint();
        render();
        if (el.inputText) el.inputText.focus();
      }
      return true;
    }
    if (e.target.closest('.sub-btn')) {
      e.stopPropagation();
      // ★事项后的分项按钮：直接弹出添加分项弹窗（归属大项预选当前行）
      openSubtaskDialog(id);
      return true;
    }
    if (e.target.closest('.pin-btn')) { e.stopPropagation(); togglePin(id); return true; }
    if (e.target.closest('.edit-btn')) { openModal(id); return true; }
    if (e.target.closest('.del-btn')) { remove(id); return true; }
    return false;
  }

  /* ---------- 列表事件委托 ----------
     以前每条待办要绑 4 个 click + 5 个 drag 监听器，100 条就是 900 个，
     而且 render 每次重建列表都要重新绑一遍。现在只在容器上绑一次，
     节点随便重建，监听器数量恒定。 */
  function bindListDelegates() {
    // O(1) 维护当前放置指示行：快速拖过相邻行时不会同时留下两条指示线，
    // 也不用每次 dragover 都 querySelectorAll 扫整个列表
    var lastDropLi = null;
    function clearDropMark() {
      if (lastDropLi) {
        lastDropLi.classList.remove('drop-before', 'drop-after', 'drop-pulse');
        lastDropLi = null;
      }
    }

    el.list.addEventListener('click', function (e) {
      // 普通视图走这里；卡片视图由上面的委托处理，避免同一次点击被处理两遍
      if (winState.card_view) return;
      handleTodoItemClick(e);
    });

    el.list.addEventListener('dragstart', function (e) {
      var li = itemOf(e.target);
      if (!li) return;
      dragId = li.getAttribute('data-id');
      li.classList.add('is-dragging');
      try { e.dataTransfer.setData('text/plain', dragId); } catch (err) { /* ignore */ }
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });

    el.list.addEventListener('dragend', function (e) {
      var li = itemOf(e.target);
      dragId = null;
      clearDropMark();
      if (li) li.classList.remove('is-dragging');
      var marks = el.list.querySelectorAll('.drop-before, .drop-after');
      for (var i = 0; i < marks.length; i++) {
        marks[i].classList.remove('drop-before', 'drop-after');
      }
    });

    el.list.addEventListener('dragover', function (e) {
      var li = dropTarget(e);
      if (!li) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (lastDropLi !== li) {
        clearDropMark();
        lastDropLi = li;
        // 落点切换时轻弹一下，拖动过程有明确吸附反馈
        li.classList.remove('drop-pulse');
        void li.offsetWidth;
        li.classList.add('drop-pulse');
      }
      var r = li.getBoundingClientRect();
      var after = (e.clientY - r.top) > r.height / 2;
      li.classList.toggle('drop-after', after);
      li.classList.toggle('drop-before', !after);
    });

    el.list.addEventListener('dragleave', function () {
      clearDropMark();
    });

    el.list.addEventListener('drop', function (e) {
      var li = dropTarget(e);
      if (!li) return;
      e.preventDefault();
      var r = li.getBoundingClientRect();
      var after = (e.clientY - r.top) > r.height / 2;
      clearDropMark();
      moveTodo(dragId, li.getAttribute('data-id'), after);
    });
  }

  function moveTodo(srcId, targetId, after) {
    var visible = visibleTodos();
    var ids = visible.map(function (x) { return x.id; });
    var from = ids.indexOf(srcId);
    if (from < 0) return;
    ids.splice(from, 1);
    var to = ids.indexOf(targetId);
    if (to < 0) return;
    ids.splice(after ? to + 1 : to, 0, srcId);

    // 按新顺序给可见项编号，其余任务保持原有相对关系
    ids.forEach(function (id, i) {
      var t = findTodo(id);
      if (t) t.order = i * 10;
    });

    save();
    render();
  }

  /* ---------- 统计 ---------- */
  function updateStats(shownList) {
    var t = todayStr();
    var all = todos.length;
    var done = 0, pending = 0, overdue = 0, todayN = 0;
    todos.forEach(function (x) {
      if (x.done) { done++; }
      else {
        pending++;
        if (x.due === t) todayN++;
        if (isOverdue(x)) overdue++;
      }
    });

    setCount(el.countAll, all);
    setCount(el.countToday, todayN);
    setCount(el.countPending, pending);
    setCount(el.countOverdue, overdue);
    setCount(el.countDone, done);

    // 进度条只算「普通待办」：置顶是长期挂着的，算进去永远走不到 100%
    var pinnedN = 0, sTotal = 0, sDone = 0;
    todos.forEach(function (x) {
      if (x.pinned) { pinnedN++; return; }
      sTotal++;
      if (x.done) sDone++;
    });

    var pct = sTotal ? Math.round((sDone / sTotal) * 100) : 0;
    el.progressPct.textContent = pct + '%';
    setFill(el.progressFill, pct);
    var note;
    if (sTotal) {
      note = '已完成 ' + sDone + ' / ' + sTotal + ' 项';
      if (pinnedN) note += '，' + pinnedN + ' 项置顶不计入';
      if (overdue) note += '，' + overdue + ' 项已逾期';
    } else if (pinnedN) {
      note = '置顶的 ' + pinnedN + ' 项不计入进度';
    } else {
      note = '还没有待办，先添加一条吧';
    }
    el.progressNote.textContent = note;

    if (el.miniCount) setCount(el.miniCount, pending);
    setFill(el.miniFill, pct);
    if (el.miniStat) el.miniStat.textContent = sDone + ' / ' + sTotal + ' 完成';

    // 卡片视图的标题/副标题由 renderCardView 按 cardTab 设置，别在这里覆盖回「全部待办」
    if (!winState.card_view) {
      el.heroTitle.textContent = heroTitleText();
      // render 已经 filter + sort 过了，别再算一遍
      var shown = shownList ? shownList.length : visibleTodos().length;
      if (filter === 'done') {
        el.heroSub.textContent = shown + ' 项已完成';
      } else if (filter === 'all') {
        el.heroSub.textContent = '共 ' + shown + ' 项 · ' + pending + ' 项未完成';
      } else {
        el.heroSub.textContent = shown + ' 项待处理';
      }
    }
  }

  function setCount(node, n) {
    if (!node) return;
    node.textContent = n;
    if (n === 0) node.classList.add('is-zero');
    else node.classList.remove('is-zero');
  }

  // 进度条只动 transform（合成层），改 width 会触发父级连续 layout，切筛选时掉帧
  function setFill(node, pct) {
    if (!node) return;
    var scale = Math.max(0, Math.min(100, pct || 0)) / 100;
    node.style.transform = 'scaleX(' + scale + ')';
  }

  /* ---------- 操作 ---------- */
  function fillCategorySelects() {
    [el.inputCategory, el.editCategory].forEach(function (sel) {
      if (!sel) return;
      var html = '';
      CATEGORIES.forEach(function (c) {
        html += '<option value="' + c.name.replace(/"/g, '&quot;') + '">' + c.name.replace(/</g, '&lt;') + '</option>';
      });
      sel.innerHTML = html;
    });
  }

  function currentCategory() {
    if (!winState.category_on) return '';
    return (el.inputCategory && el.inputCategory.value) || (CATEGORIES[0] || DEFAULT_CATEGORIES[0]).name;
  }

  /* ---------- 添加分项弹窗 ----------
     ★输入区的「＋ 分项」按钮、大项行内的「+分项」按钮，都直接打开此弹窗。
       分项只填内容：时间 / 优先级 / 分类 / 重复全部继承大项。 */
  function openSubtaskDialog(parentId) {
    var opts = todos.filter(function (t) { return !t.done && !t.parentId; });
    if (!opts.length) { toast('先添加一条大项，再给它加分项'); return; }
    el.subParent.innerHTML = opts.map(function (t) {
      return '<option value="' + escHtml(t.id) + '">' + escHtml(t.title.slice(0, 18)) + '</option>';
    }).join('');
    el.subParent.value = (parentId && opts.some(function (t) { return t.id === parentId; }))
      ? parentId : opts[0].id;
    el.subText.value = '';
    el.subMask.hidden = false;
    document.body.classList.add('modal-open');
    setTimeout(function () { el.subText.focus(); }, 50);
  }

  function closeSubtaskDialog() {
    if (!el.subMask || el.subMask.hidden) return;
    el.subMask.hidden = true;
    document.body.classList.remove('modal-open');
  }

  function commitSubtaskDialog() {
    var raw = el.subText.value.trim();
    if (!raw) { toast('内容不能为空'); el.subText.focus(); return; }
    var p = findTodo(el.subParent.value);
    if (!p) { toast('请选择大项'); return; }
    var q = parseQuickInput(raw);
    var task = {
      id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title: q.title || raw,
      priority: p.priority || 'medium',
      due: p.due || '',
      time: p.time || '',
      repeat: p.repeat || 'none',
      note: '',
      category: p.category || '',
      parentId: p.id,
      done: false,
      createdAt: Date.now()
    };
    todos.unshift(task);
    save();
    render();
    // ★连续添加分项：保存后不清弹窗，只清内容、保持归属，可继续加下一条
    el.subText.value = '';
    el.subText.focus();
    toast('已添加分项，可继续添加');
  }

  /** 选中大项后给输入框显示「正在为 xxx 添加分项」提示，Esc 可取消 */
  function syncParentHint() {
    var p = activeParentId ? findTodo(activeParentId) : null;
    if (!p || p.done || p.parentId) activeParentId = '';
    if (el.parentHint) {
      el.parentHint.hidden = !activeParentId;
      if (activeParentId) {
        el.parentHintText.textContent = '↳ 为「' + p.title + '」添加分项 · 时间/优先级跟随大项 · Enter 添加 / Esc 取消';
        el.inputText.placeholder = '给「' + p.title + '」加分项（只填内容）…';
      } else {
        el.inputText.placeholder = '添加待办…';
      }
    }
  }

  function addTodo() {
    var raw = el.inputText.value.trim();
    if (!raw) { el.inputText.focus(); return; }

    var parent = activeParentId ? findTodo(activeParentId) : null;
    if (parent && (parent.done || parent.parentId)) { activeParentId = ''; parent = null; syncParentHint(); }

    var q = parseQuickInput(raw);
    var title = q.title || raw;

    var task = {
      id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title: title,
      priority: q.priority || composePriority,
      due: q.due || el.inputDate.value || '',
      time: q.time || '',
      repeat: q.repeat || composeRepeat || 'none',
      note: '',
      category: (q.category && winState.category_on) ? q.category : currentCategory(),
      parentId: parent ? parent.id : '',
      done: false,
      createdAt: Date.now()
    };
    // ★分项只填任务标题：时间 / 优先级 / 分类 / 重复全部跟随大项
    if (parent) {
      task.priority = parent.priority || 'medium';
      task.due = parent.due || '';
      task.time = parent.time || '';
      task.repeat = parent.repeat || 'none';
      task.category = parent.category || '';
      task.note = '';
    }

    // 新任务排在最前：给一个比现有 order 更小的值
    var minOrder = null;
    todos.forEach(function (x) {
      if (typeof x.order === 'number') {
        if (minOrder === null || x.order < minOrder) minOrder = x.order;
      }
    });
    if (minOrder !== null) task.order = minOrder - 10;

    todos.unshift(task);
    hideUndoBar();   // 新增任务会改变数组下标，撤销条的原位置不再安全
    enterIds[task.id] = 1;

    el.inputText.value = '';
    el.inputDate.value = '';
    setComposeRepeat('none');
    syncDateField();
    updateParseHint();
    save();
    render();
    // 新任务排在最前：列表如果滚在下面，用户根本看不到它加上了
    scrollListTop();
    // 分项模式保留选中态，方便连续给同一个大项追加分项
    if (parent) {
      syncParentHint();
      el.inputText.focus();
    } else if (isMiniMode()) closeComposer();
    else el.inputText.focus();

    var extras = [];
    if (task.due) extras.push(formatDue(task.due));
    if (task.time) extras.push(task.time);
    if (task.repeat !== 'none') extras.push(REPEAT_TEXT[task.repeat]);
    toast((parent ? '已添加分项' : '已添加') + (extras.length ? '：' + extras.join(' · ') : ''));
    return task.id;
  }

  /** 圆钮弹一下：勾号绘制 + 轻微弹性缩放，避免「啪」一下跳走 */
  function popCheck(id) {
    var node = findItemNode(id);
    var b = node ? node.querySelector('.check') : null;
    if (!b) return;
    b.classList.remove('is-popping');
    void b.offsetWidth;   // 重启动画
    b.classList.add('is-popping');
  }

  function toggle(id) {
    var t = findTodo(id);
    if (!t || completingIds[id]) return;

    if (!t.done && t.repeat && t.repeat !== 'none') {
      // 重复任务：完成后直接滚到下一次，保持未完成
      var next = nextDueDate(t.due, t.repeat);
      t.lastDoneAt = Date.now();
      t.doneCount = (t.doneCount || 0) + 1;
      t.due = next;
      t.done = false;
      t.doneAt = null;
      save();
      render();
      popCheck(id);
      toast('已完成 · 下次 ' + formatDue(next) + (t.time ? ' ' + t.time : ''));
      return;
    }

    var nowDone = !t.done;
    t.done = nowDone;
    t.doneAt = nowDone ? Date.now() : null;
    // 大项勾选/取消时，其分项同步完成/恢复
    var kids = todos.filter(function (x) { return x.parentId === t.id; });
    kids.forEach(function (k) { k.done = nowDone; k.doneAt = nowDone ? Date.now() : null; });
    if (nowDone && activeParentId === t.id) { activeParentId = ''; syncParentHint(); }
    save();

    // 先在现有 DOM 圆钮上播勾号动画，动画结束后再重渲染换位/退场，
    // 不立刻 render() —— 否则节点当场重建，勾号动画根本来不及播
    var ids = [id].concat(kids.map(function (k) { return k.id; }));
    var willDisappear = nowDone && (filter === 'today' || filter === 'pending' || filter === 'overdue');
    ids.forEach(function (cid) {
      var node = findItemNode(cid);
      if (!node) return;
      var b = node.querySelector('.check');
      // 立即同步视觉状态（划线 + 圆钮），动画结束后再重排换位/退场
      node.classList.toggle('is-done', nowDone);
      if (b) {
        b.classList.toggle('is-checked', nowDone);
        b.classList.add('is-popping');
        b.title = nowDone ? '标记为未完成' : '标记为完成';
      }
      if (willDisappear) {
        completingIds[cid] = 1;
        node.classList.add('is-completing');
      }
    });
    var delay = prefersReducedMotion()
      ? 0
      : (willDisappear ? 620 : (nowDone ? 330 : 220));
    if (delay) {
      setTimeout(function () {
        ids.forEach(function (cid) { delete completingIds[cid]; });
        render();
      }, delay);
    } else {
      render();
    }
  }

  function togglePin(id) {
    var t = findTodo(id);
    if (!t) return;
    t.pinned = !t.pinned;
    save();
    render();
    toast(t.pinned ? '已置顶：' + (t.title.length > 14 ? t.title.slice(0, 14) + '…' : t.title)
                   : '已取消置顶');
  }

  function findItemNode(id) {
    var nodes = el.list.children;
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute('data-id') === id) return nodes[i];
    }
    return null;
  }

  /** 真正从数据里删掉（退场动画结束后、或系统要求减少动画时走这里）。 */
  /* ---------- 删除撤销（对齐手机版 5 秒撤销条） ---------- */
  var undoState = { entries: [], timer: null, deadline: 0 };

  function captureUndo(predicate) {
    var entries = [];
    todos.forEach(function (t, i) {
      if (predicate(t)) entries.push({ index: i, todo: t });
    });
    return entries;
  }

  function hideUndoBar() {
    if (undoState.timer) { clearInterval(undoState.timer); undoState.timer = null; }
    undoState.entries = [];
    if (el.undoBar) el.undoBar.hidden = true;
  }

  function showUndoBar(entries, label) {
    hideUndoBar();
    if (!entries.length) return;
    undoState.entries = entries;
    undoState.deadline = Date.now() + 5000;
    if (el.undoText) el.undoText.textContent = label;
    if (el.undoFill) el.undoFill.style.transform = 'scaleX(1)';
    if (el.undoBar) el.undoBar.hidden = false;
    undoState.timer = setInterval(function () {
      var left = undoState.deadline - Date.now();
      if (left <= 0) { hideUndoBar(); return; }
      if (el.undoFill) el.undoFill.style.transform = 'scaleX(' + (left / 5000) + ')';
    }, 60);
  }

  function performUndo() {
    var entries = undoState.entries;
    if (!entries.length) return;
    hideUndoBar();
    entries.slice().sort(function (a, b) { return a.index - b.index; })
      .forEach(function (e) { todos.splice(Math.min(e.index, todos.length), 0, e.todo); });
    save();
    render();
    toast('已撤销删除');
  }
  if (el.undoBtn) el.undoBtn.addEventListener('click', performUndo);

  function removeNow(id) {
    delete leavingIds[id];
    var at = -1;
    for (var k = 0; k < todos.length; k++) if (todos[k].id === id) { at = k; break; }
    if (at < 0) return false;
    var name = todos[at].title;
    // 大项删除时连带删除其分项，撤销时也要一起原样恢复
    var targets = {};
    targets[id] = 1;
    var entries = captureUndo(function (x) {
      if (x.parentId === id) { targets[x.id] = 1; return true; }
      return !!targets[x.id];
    });
    var kidCount = entries.length - 1;
    todos = todos.filter(function (x) { return !targets[x.id]; });
    if (activeParentId === id || (activeParentId && !findTodo(activeParentId))) {
      activeParentId = '';
      syncParentHint();
    }
    save();
    render();
    var label = '已删除：' + (name.length > 18 ? name.slice(0, 18) + '…' : name)
      + (kidCount ? '（含 ' + kidCount + ' 个分项）' : '');
    showUndoBar(entries, label);
    toast(label);
    return true;
  }

  function prefersReducedMotion() {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { return false; }
  }

  function remove(id) {
    var idx = -1;
    for (var i = 0; i < todos.length; i++) if (todos[i].id === id) { idx = i; break; }
    if (idx < 0 || leavingIds[id]) return;

    var li = findItemNode(id);
    // 没有节点，或用户系统里关了动画：直接删，别硬等 200ms
    if (!li || prefersReducedMotion()) { removeNow(id); return; }

    // 先量高度，再过渡到 0：后面的项是「滑」上来的，不是瞬间跳一格。
    // 高度收完才真正从数据里删掉，所以这期间它还在 DOM 里。
    leavingIds[id] = 1;
    li.classList.add('is-leaving');
    var h = li.getBoundingClientRect().height;
    li.style.overflow = 'hidden';
    li.style.height = h + 'px';
    void li.offsetHeight;                       // 让起点高度先落地
    li.style.transition = 'height 0.2s var(--ease), padding 0.2s var(--ease), '
      + 'opacity 0.15s linear, transform 0.2s var(--ease)';
    li.style.height = '0px';
    li.style.paddingTop = '0px';
    li.style.paddingBottom = '0px';
    li.style.opacity = '0';
    li.style.transform = 'translateX(10px)';
    setTimeout(function () { removeNow(id); }, 205);
  }

  function clearDone() {
    var entries = captureUndo(function (t) { return t.done; });
    var n = entries.length;
    if (!n) { toast('没有已完成的待办'); return; }
    todos = todos.filter(function (t) { return !t.done; });
    save();
    render();
    showUndoBar(entries, '已清除 ' + n + ' 项已完成');
    toast('已清除 ' + n + ' 项已完成');
  }

  /* ---------- 任务行右键菜单 ---------- */
  var ctxTodoId = '';
  function closeCtxMenu() {
    if (el.ctxMenu) el.ctxMenu.hidden = true;
    ctxTodoId = '';
  }
  function fallbackCopy(text, cb) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy');
      ta.remove();
      cb && cb();
    } catch (e) { toast('复制失败'); }
  }
  if (el.ctxMenu) {
    document.addEventListener('contextmenu', function (e) {
      var li = e.target && e.target.closest ? e.target.closest('.todo-item') : null;
      if (!li) { closeCtxMenu(); return; }
      var id = li.getAttribute('data-id');
      var t = findTodo(id);
      if (!t) { closeCtxMenu(); return; }
      e.preventDefault();
      ctxTodoId = id;
      if (el.ctxPin) el.ctxPin.textContent = t.pinned ? '取消置顶' : '置顶';
      el.ctxMenu.hidden = false;
      var w = el.ctxMenu.offsetWidth, h = el.ctxMenu.offsetHeight;
      el.ctxMenu.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - w - 6)) + 'px';
      el.ctxMenu.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - h - 6)) + 'px';
    });
    el.ctxMenu.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-ctx]');
      if (!btn || !ctxTodoId) return;
      var id = ctxTodoId, act = btn.getAttribute('data-ctx'), t = findTodo(id);
      closeCtxMenu();
      if (!t) return;
      if (act === 'pin') { togglePin(id); return; }
      if (act === 'priority') {
        var p = btn.getAttribute('data-priority');
        t.priority = p;
        todos.forEach(function (k) { if (k.parentId === id) k.priority = p; });
        save(); render();
        toast('优先级已改为' + (p === 'high' ? '高' : p === 'low' ? '低' : '中'));
        return;
      }
      if (act === 'remind') {
        openModal(id);
        setTimeout(function () { if (el.editTime) el.editTime.focus(); }, 60);
        return;
      }
      if (act === 'copy') {
        var done = function () { toast('已复制标题'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(t.title).then(done).catch(function () {
            fallbackCopy(t.title, done);
          });
        } else fallbackCopy(t.title, done);
        return;
      }
      if (act === 'delete') { remove(id); }
    });
    document.addEventListener('mousedown', function (e) {
      if (!el.ctxMenu.hidden && !el.ctxMenu.contains(e.target)) closeCtxMenu();
    });
    window.addEventListener('scroll', closeCtxMenu, true);
  }

  /* ---------- 弹窗 ---------- */
  function openModal(id) {
    var t = findTodo(id);
    if (!t) return;
    editingId = id;
    editPriority = t.priority || 'medium';

    el.editText.value = t.title;
    el.editDate.value = t.due || '';
    el.editTime.value = t.time || '';
    el.editRepeat.value = t.repeat || 'none';
    el.editNote.value = t.note || '';
    if (el.editCategory) {
      var known = CATEGORIES.some(function (c) { return c.name === t.category; });
      el.editCategory.value = known ? t.category : CATEGORIES[0].name;
    }
    syncSeg(el.editPrioritySeg, editPriority);
    syncPlainEmpty();

    el.modalMask.classList.remove('is-closing');
    el.modalMask.hidden = false;
    // 弹窗是整屏操作，标题栏（图钉/最小化/关闭）留在上面又挡又乱
    document.body.classList.add('modal-open');
    setTimeout(function () { el.editText.focus(); el.editText.select(); }, 60);
  }

  /* 点遮罩关闭：必须「按下」和「松开」都在遮罩本身上才算。
     只判断 click 的 target 有个坑：在弹窗里拖选文字、鼠标滑到遮罩上松开时，
     click 的目标会变成遮罩 —— 弹窗当场关掉，刚编辑的内容全丢。 */
  function bindMaskTap(mask, onTap) {
    if (!mask) return;
    var downOnMask = false;
    mask.addEventListener('mousedown', function (e) {
      downOnMask = (e.target === mask);
    });
    mask.addEventListener('click', function (e) {
      var hit = downOnMask && e.target === mask;
      downOnMask = false;
      if (hit) onTap();
    });
  }

  // 遮罩退场：先淡出再把 hidden 立起来，避免「啪」地硬切
  function fadeOutMask(mask, ms) {
    if (!mask || mask.hidden) return null;
    mask.classList.add('is-closing');
    return function () {
      // 退场途中又被打开（比如连点两下）就别藏了
      if (!mask.classList.contains('is-closing')) return;
      mask.classList.remove('is-closing');
      mask.hidden = true;
    };
  }

  function closeModal() {
    if (el.modalMask.hidden) return;
    var finish = fadeOutMask(el.modalMask, 150);
    editingId = null;
    resetIdleTimer();
    // 遮罩 z-index 本来就压在标题栏上面，退场期间不会露出来，可以立即恢复
    document.body.classList.remove('modal-open');
    setTimeout(finish, 150);
  }

  function findTodo(id) {
    for (var i = 0; i < todos.length; i++) if (todos[i].id === id) return todos[i];
    return null;
  }

  /* ---------- 数据清洗 ----------
     磁盘文件和备份都是外部数据：可能少字段、类型不对、甚至混进 null。
     以前直接拿去排序，sortTodos 里读 null.pinned 当场抛错，
     整个列表一片空白 —— 用户看到的就是「数据没了」。 */
  var REPEAT_KEYS = ['none', 'daily', 'weekday', 'weekly', 'monthly', 'yearly'];
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var TIME_RE = /^\d{2}:\d{2}$/;

  function normalizeTodos(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var seen = {};
    var base = Date.now();
    list.forEach(function (raw, i) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      var id = (typeof raw.id === 'string' && raw.id) ? raw.id : '';
      if (!id || seen[id]) {
        // 缺 id 或重复 id：补一个。没有 id 的条目点不动、拖不动
        id = 't' + (base + i).toString(36) + Math.random().toString(36).slice(2, 6);
      }
      seen[id] = 1;
      var title = (typeof raw.title === 'string'
        ? raw.title
        : String(raw.title == null ? '' : raw.title)).trim();
      var item = {
        id: id,
        title: title.slice(0, 200) || '未命名',
        priority: (raw.priority === 'high' || raw.priority === 'low') ? raw.priority : 'medium',
        due: (typeof raw.due === 'string' && DATE_RE.test(raw.due)) ? raw.due : '',
        time: (typeof raw.time === 'string' && TIME_RE.test(raw.time)) ? raw.time : '',
        repeat: REPEAT_KEYS.indexOf(raw.repeat) >= 0 ? raw.repeat : 'none',
        note: typeof raw.note === 'string' ? raw.note.slice(0, 500) : '',
        done: !!raw.done,
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : base + i
      };
      if (raw.pinned) item.pinned = true;
      if (typeof raw.order === 'number' && isFinite(raw.order)) item.order = raw.order;
      if (typeof raw.doneAt === 'number') item.doneAt = raw.doneAt;
      if (typeof raw.doneCount === 'number') item.doneCount = raw.doneCount;
      if (typeof raw.lastDoneAt === 'number') item.lastDoneAt = raw.lastDoneAt;
      if (typeof raw.category === 'string' && raw.category.trim()) item.category = raw.category.trim().slice(0, 12);
      if (typeof raw.parentId === 'string' && raw.parentId.trim()) item.parentId = raw.parentId.trim().slice(0, 40);
      out.push(item);
    });
    // ★同步/导入兜底：父项不存在（另一端删了大项）或自指的分项，清掉 parentId 变普通待办，
    //   否则渲染时被「分项跟随大项」过滤掉，看着像数据丢了
    var rootIds = {};
    out.forEach(function (t) { if (!t.parentId) rootIds[t.id] = 1; });
    out.forEach(function (t) {
      if (t.parentId && (t.parentId === t.id || !rootIds[t.parentId])) delete t.parentId;
    });
    return out;
  }

  function saveEdit() {
    var t = findTodo(editingId);
    if (!t) { closeModal(); return; }
    var text = el.editText.value.trim();
    if (!text) { toast('内容不能为空'); el.editText.focus(); return; }

    t.title = text;
    t.priority = editPriority;
    t.due = el.editDate.value || '';
    t.time = el.editTime.value || '';
    t.repeat = el.editRepeat.value || 'none';
    t.note = el.editNote.value.trim();
    t.category = winState.category_on && el.editCategory ? el.editCategory.value : '';

    save();
    closeModal();
    render();
    toast('已保存');
  }

  /* ---------- 分段控件 ---------- */
  function syncSeg(seg, value) {
    if (!seg) return;
    var btns = seg.querySelectorAll('.seg-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-priority') === value);
    }
  }

  /* ---------- Toast ---------- */
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    el.toast.classList.remove('is-hiding');
    if (toastTimer) clearTimeout(toastTimer);
    if (toastHideTimer) clearTimeout(toastHideTimer);
    toastTimer = setTimeout(function () {
      // 先放 0.18s 退场再 hidden，别 2.2 秒一到直接没了
      el.toast.classList.add('is-hiding');
      toastHideTimer = setTimeout(function () {
        el.toast.hidden = true;
        el.toast.classList.remove('is-hiding');
      }, 180);
    }, 2200);
  }

  /* ---------- 通用输入 / 确认弹窗 ----------
     WebView2 不支持 window.prompt()，confirm() 的行为在各版本也不一致，
     所以统一用自绘弹窗，返回 Promise，风格与整体玻璃材质一致。 */
  var dlgResolve = null;

  function openDialog(opts) {
    if (!el.dlgMask) {
      // 极端兜底：界面缺少弹窗节点时退回原生（浏览器预览用）
      if (opts.input) {
        var v = window.prompt(opts.title || '', opts.value || '');
        return Promise.resolve(v === null ? null : v);
      }
      return Promise.resolve(window.confirm(opts.title || '') ? true : false);
    }
    return new Promise(function (resolve) {
      dlgResolve = resolve;
      el.dlgTitle.textContent = opts.title || '';
      var hasDesc = !!(opts.desc && opts.desc.length);
      el.dlgDesc.hidden = !hasDesc;
      el.dlgDesc.textContent = hasDesc ? opts.desc : '';
      el.dlgInput.hidden = !opts.input;
      if (opts.input) {
        el.dlgInput.value = opts.value || '';
        el.dlgInput.maxLength = opts.maxlength || 16;
      }
      el.dlgOk.textContent = opts.okText || '确定';
      el.dlgMask.classList.remove('is-closing');
      el.dlgMask.hidden = false;
      if (opts.input) {
        setTimeout(function () { el.dlgInput.focus(); el.dlgInput.select(); }, 30);
      }
    });
  }

  function closeDialog(result) {
    var finish = fadeOutMask(el.dlgMask, 140);
    if (finish) setTimeout(finish, 140);
    var r = dlgResolve;
    dlgResolve = null;
    if (r) r(result);
  }

  function askText(title, value, maxlength) {
    return openDialog({ title: title, input: true, value: value || '', maxlength: maxlength || 16 });
  }

  function askConfirm(title, desc, okText) {
    return openDialog({ title: title, desc: desc, input: false, okText: okText || '确定' });
  }

  if (el.dlgOk) {
    el.dlgOk.addEventListener('click', function () {
      var inputShown = el.dlgInput && !el.dlgInput.hidden;
      closeDialog(inputShown ? el.dlgInput.value : true);
    });
  }
  if (el.dlgCancel) {
    el.dlgCancel.addEventListener('click', function () { closeDialog(null); });
  }
  bindMaskTap(el.dlgMask, function () { closeDialog(null); });
  if (el.dlgInput) {
    el.dlgInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); el.dlgOk.click(); }
    });
  }

  /* ---------- 日期占位状态 ---------- */
  function syncDateField() {
    var field = el.inputDate.closest('.date-field');
    if (!field) return;
    field.classList.toggle('is-empty', !el.inputDate.value);
  }

  /* ---------- 添加区的重复周期 ----------
     和日期并排：都是「什么时候做」的信息。
     选中非「不重复」时整块变强调色，一眼能看出这条是周期任务。 */
  function setComposeRepeat(value) {
    composeRepeat = value || 'none';
    if (el.inputRepeat) el.inputRepeat.value = composeRepeat;
    if (el.repeatField) el.repeatField.classList.toggle('is-set', composeRepeat !== 'none');
  }

  /* ---------- 快速语法提示 ---------- */
  function updateParseHint() {
    if (!el.parseHint) return;
    var raw = el.inputText.value.trim();
    if (!raw) { el.parseHint.hidden = true; return; }

    var q = parseQuickInput(raw);
    var bits = [];
    if (q.due) bits.push(formatDue(q.due));
    if (q.time) bits.push(q.time);
    if (q.repeat) {
      bits.push(REPEAT_TEXT[q.repeat]);
      // 文字里写了「每天/每周」就顺手把下拉同步过去，避免两处显示不一致
      if (q.repeat !== composeRepeat) setComposeRepeat(q.repeat);
    }
    if (q.priority) bits.push('优先级' + PRIO_TEXT[q.priority]);
    if (q.category) bits.push('分类' + q.category);

    if (!bits.length) { el.parseHint.hidden = true; return; }
    el.parseHint.textContent = bits.join(' · ');
    el.parseHint.hidden = false;
  }

  /* ---------- 检查更新 ----------
     version.json 放在仓库根目录。GitHub 直连在国内经常不通，
     所以按「jsDelivr → gh-proxy → ghfast → GitHub raw」顺序依次尝试，
     任何一个成功即返回。全部失败则视为网络问题，不打扰用户。 */

  var REPO = 'NiUKinGDoM/xixi-todo-desktop';
  // 顺序说明：raw 永远是最新的，放第一位保证发版后立刻生效
  // （jsDelivr 对 @main 有最长 12 小时缓存，放后面做兜底）
  // 顺序有讲究：jsDelivr 对 @main 有最长 12 小时缓存，发版后可能还返回旧清单，
  // 所以先问两个 GitHub 反代，raw 在前一台机器上常被拦，放最后兜底。
  var UPDATE_SOURCES = [
    // ghfast 排第一：实测它的缓存最松，发版后基本能立刻拿到新清单。
    // gh-proxy 会按路径缓存，发版后可能还吐旧版本（并行取最高版本兜住了这点）。
    'https://ghfast.top/https://raw.githubusercontent.com/' + REPO + '/main/version.json',
    'https://gh-proxy.com/https://raw.githubusercontent.com/' + REPO + '/main/version.json',
    'https://cdn.jsdelivr.net/gh/' + REPO + '@main/version.json',
    'https://raw.githubusercontent.com/' + REPO + '/main/version.json'
  ];

  // 兜底的一路：GitHub 官方 Releases API。反代缓存 version.json 可能十几分钟
  // 还是旧版本，API 不走缓存，发版后立刻就能看到新 tag。
  var API_LATEST = 'https://api.github.com/repos/' + REPO + '/releases/latest';

  // 清单里没有下载地址时用的默认镜像（API 那一路只有版本号，没有 downloads）
  var DEFAULT_DOWNLOAD = 'https://github.com/' + REPO + '/releases/latest/download/xixi-todo-setup.exe';
  var DEFAULT_MIRRORS = [
    'https://ghfast.top/' + DEFAULT_DOWNLOAD,
    'https://gh-proxy.com/' + DEFAULT_DOWNLOAD,
    'https://ghproxy.net/' + DEFAULT_DOWNLOAD,
    DEFAULT_DOWNLOAD
  ];

  var updateState = {
    checking: false,
    latest: null,
    hasUpdate: false,
    manifest: null,     // 最近一次拿到的清单，点「发现新版本」时直接用，不再重查
    task: null,         // 正在跑的那次检查，重复点击复用它
    askResult: false    // 这次检查结束后要不要给反馈（用户点过就要）
  };
  var currentVersion = '';
  // 自动弹更新框的记录：同一个版本、同一天只弹一次，免得每次开都打扰
  var UPDATE_PROMPT_KEY = 'updatePrompted';

  function parseVer(v) {
    return String(v || '').replace(/^v/i, '').split('.')
      .map(function (x) { return parseInt(x, 10) || 0; });
  }

  function compareVer(a, b) {
    var pa = parseVer(a), pb = parseVer(b);
    var n = Math.max(pa.length, pb.length);
    for (var i = 0; i < n; i++) {
      var x = pa[i] || 0, y = pb[i] || 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  }

  function fetchWithTimeout(url, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) { done = true; reject(new Error('timeout')); }
      }, ms);

      fetch(url, { cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('http ' + r.status);
          return r.json();
        })
        .then(function (data) {
          if (!done) { done = true; clearTimeout(timer); resolve(data); }
        })
        .catch(function (e) {
          if (!done) { done = true; clearTimeout(timer); reject(e); }
        });
    });
  }

  function fetchUpdateManifest() {
    // 并行问所有源，取版本号最高的那份。
    // 之前是串行「第一个成功的就用」，结果撞上镜像缓存就废了：
    // gh-proxy 缓存着 1.5.0，后面的 ghfast 明明已经有 1.5.1，
    // 却因为前一个已经"成功"而根本不会被问到，用户永远收不到新版本。
    var jobs = UPDATE_SOURCES.map(function (url) {
      return fetchWithTimeout(url, 4500).then(function (data) {
        if (!data || !data.version) throw new Error('bad manifest');
        return data;
      }).catch(function () { return null; });
    });

    // Releases API：没有缓存的独立一路，拿到的版本号最可信
    jobs.push(fetchWithTimeout(API_LATEST, 4500).then(function (rel) {
      var tag = rel && (rel.tag_name || rel.name);
      if (!tag) throw new Error('bad release');
      return {
        version: String(tag).replace(/^v/i, ''),
        notes: rel.body || '',
        downloads: null
      };
    }).catch(function () { return null; }));

    return Promise.all(jobs).then(function (list) {
      var best = null;
      list.forEach(function (data) {
        if (!data) return;
        if (!best || compareVer(data.version, best.version) > 0) best = data;
      });
      if (!best) throw new Error('all sources failed');
      return best;
    });
  }

  function setUpdateBadge(on) {
    updateState.hasUpdate = !!on;
    if (el.btnSettings) el.btnSettings.classList.toggle('has-update', !!on);
    if (el.btnSettingsMini) el.btnSettingsMini.classList.toggle('has-update', !!on);
    renderUpdateLabel();
  }

  /** 更新行上的文字与转圈状态：只有一个来源，避免两边对不上。 */
  function renderUpdateLabel() {
    if (el.menuUpdate) {
      el.menuUpdate.classList.toggle('is-checking', updateState.checking);
    }
    if (!el.updateLabel) return;
    if (updateState.checking) {
      el.updateLabel.textContent = '检查中…';
    } else if (updateState.hasUpdate) {
      el.updateLabel.textContent = updateState.latest
        ? '发现新版本 ' + updateState.latest
        : '发现新版本';
    } else {
      el.updateLabel.textContent = '检查更新';
    }
  }

  function setChecking(on) {
    updateState.checking = !!on;
    renderUpdateLabel();
  }

  /** 用户正开着别的面板（编辑、确认框、添加抽屉）时，别弹出更新框抢焦点。 */
  function uiBusy() {
    if (el.modalMask && !el.modalMask.hidden) return true;
    if (el.dlgMask && !el.dlgMask.hidden) return true;
    if (el.updMask && !el.updMask.hidden) return true;
    return document.body.classList.contains('is-adding');
  }

  /** 开机自动查：同一版本同一天只自动弹一次，其他时候只亮小红点。 */
  function shouldAutoPrompt(version) {
    try {
      var raw = localStorage.getItem(UPDATE_PROMPT_KEY) || '';
      var today = new Date().toISOString().slice(0, 10);
      return raw !== version + '@' + today;
    } catch (e) {
      return true;
    }
  }

  function markAutoPrompted(version) {
    try {
      var today = new Date().toISOString().slice(0, 10);
      localStorage.setItem(UPDATE_PROMPT_KEY, version + '@' + today);
    } catch (e) { /* 存不了就算了，下次再弹 */ }
  }

  /* ---------- 更新日志（内置，离线可看） ---------- */
  var CHANGELOG = [
    { v: 'v1.9.5', d: '2027-01-01', items: [
      '【新增】删除后 5 秒撤销条、任务行右键菜单（置顶/优先级/提醒/复制/删除）、全部完成庆祝画面与今日完成数',
      '【新增】依赖锁版本 requirements.txt 与 GitHub Actions CI',
      '【修复】更新下载链接指向 xixi-todo-desktop；更新下载与 WebDAV 严格校验证书，更新包校验 SHA-256',
      '【修复】双端同时修改时暂停自动覆盖并提示选择；轮询改只拉 meta；多屏按各屏 DPI 换算；安装包检查 WebView2',
      '【优化】勾选完成先划掉标题再淡出补位；拖拽放大阴影与落点轻弹吸附'
    ]},
    { v: 'v1.9.4', d: '2026-12-30', items: [
      '【新增】卡片视图分组列表增加行间距与分项独立缩进小卡，展开分项后不再拥挤',
      '【修复】修复卡片视图每行任务挤在一起的问题；周视图「N 项 / 还有 N 项」改按大项计数',
      '【优化】卡片分组与周视图统一使用 flex 行间距，分项行带淡靛蓝底与缩进竖线'
    ]},
    { v: 'v1.9.3', d: '2026-12-30', items: [
      '【新增】卡片视图星标/计划周月年/已完成各页展开分项行，可直接勾选完成框',
      '【新增】已完成页新增「已完成分项」分组，父项仍在进行中时已完成分项也不遗漏',
      '【修复】修复卡片视图各页看不到分项、无法直接勾选分项完成框的问题',
      '【优化】分组列表统一按大项+分项顺序渲染，复用既有分项缩进样式'
    ]},
    { v: 'v1.9.2', d: '2026-12-30', items: [
      '【优化】去掉添加区多余的归属大项下拉，输入区更简洁；分项仍通过「分项」按钮与大项行内入口添加',
      '【修复】清理归属下拉遗留样式与同步逻辑，避免空控件残留'
    ]},
    { v: 'v1.9.1', d: '2026-12-30', items: [
      '【优化】拖拽排序的放置指示改为 O(1) 跟踪当前行，快速拖过相邻行不再残留两条指示线',
      '【修复】「分项」「新增分类」「添加分项」等纯文字按钮去掉「＋」号，统一文字风格'
    ]},
    { v: 'v1.9.0', d: '2026-12-30', items: [
      '【修复】添加区「＋ 分项」按钮：输完总任务点它先建总任务，再打开分项弹窗直接加子任务',
      '【修复】分项弹窗「继续添加」可连续加多条分项，保存后自动清空内容、保持归属',
      '【修复】分项按钮尺寸与 v1.8.3 选项行对齐，不再撑满整行',
      '【新增】大项行内「+分项」按钮直接弹添加分项弹窗，只填内容，其余跟随大项',
      '【优化】样式整体回到 v1.8.3，功能全部保留'
    ]},
    { v: 'v1.8.10', d: '2026-12-30', items: [
      '【优化】整体样式回到 v1.8.3，功能全部保留',
      '【新增】添加区「＋ 分项」按钮：输完总任务点它先建总任务，再打开分项弹窗直接加子任务，「继续添加」可连续加多条',
      '【新增】大项行内「+分项」按钮直接弹添加分项弹窗，只填内容，其余跟随大项',
      '【修复】分项行不再显示优先级、日期、重复等继承信息；分项按钮尺寸与选项行对齐'
    ]},
    { v: 'v1.8.9', d: '2026-12-30', items: [
      '修复：卡片视图按钮点击全部失效（点击处理函数作用域错误导致 ReferenceError）',
      '修复：添加待办/分项后列表与归属下拉同步刷新',
      '新增：添加待办可直接选「归属大项」建立分项（普通/卡片视图共用）',
      '新增：分项只填内容，时间、优先级、分类、重复跟随大项'
    ]},
    { v: 'v1.8.8', d: '2026-12-30', items: [
      '新增：添加待办可直接选「归属大项」建立分项，普通视图与卡片视图共用',
      '新增：分项只填内容，时间、优先级、分类、重复跟随大项',
      '修复：点击大项主体选中后回车创建分项在卡片视图不生效',
      '修复：卡片视图补齐勾选、置顶、编辑、删除与 +分项 行内操作',
      '修复：同步导入清理孤儿分项，避免数据被过滤隐藏',
      '修复：分项清除按钮恢复方框小圆角'
    ]},
    { v: 'v1.8.7', d: '2026-12-30', items: [
      '新增：大项行内「+分项」按钮，点一下直接进入为该大项添加分项的模式',
      '优化：恢复方框风格，按钮、标签、输入框、分段回到小圆角方框'
    ]},
    { v: 'v1.8.6', d: '2026-12-29', items: [
      '新增：快速语法支持 #分类（如「写周报 #工作」），自动归类并去掉标签',
      '优化：全站小方框统一圆角，按钮、标签、图标钮、分段、输入框全部改为胶囊圆角',
      '修复：补全 v1.8.5 更新日志记录'
    ]},
    { v: 'v1.8.5', d: '2026-12-29', items: [
      '新增：大项回车默认创建分项，Esc 取消归属，卡片视图只显示大项',
      '新增：完成勾选改为圆形勾选钮，勾号描边动画与退场动画',
      '修复：2K 屏幕 150% 缩放下窗口被放大 1.5 倍或跑出屏幕，统一逻辑/物理像素坐标与贴边收起',
      '修复：冒烟测试读取样式表偶发失败，测试副本改为内联样式'
    ]},
    { v: 'v1.8.4', d: '2026-12-28', items: [
      '新增：小窗顶栏整条改悬浮椭圆胶囊横条，标题、计数与按钮都收进胶囊；分类标题改椭圆胶囊，去掉通栏长方形底色',
      '优化：分类胶囊、计划分段与顶栏计数统一椭圆样式',
      '修复：系统开启「减少动画」时保留设置开关圆钮的滑移反馈'
    ]},
    { v: 'v1.8.3', d: '2026-12-28', items: [
      '新增：按 720p / 1080p / 2K / 4K 屏幕工作区自适应迷你卡片与完整视图尺寸，窗口不盖任务栏、大屏适度放大',
      '优化：补 720p 矮屏与大屏宽屏响应式布局，设置页与日历随窗口高度自适应',
      '修复：系统开启「减少动画」时保留设置开关圆钮的滑移反馈'
    ]},
    { v: 'v1.8.2', d: '2026-12-25', items: [
      '新增：分类定义纳入 WebDAV 云端同步（categories.json + categories.meta.json），与待办各自独立时间戳判新旧，双端分类增删改自动互通',
      '优化：分类改动 2 秒防抖同步、关窗前补推；手动上传/下载一键同步待办与分类；云端分类格式统一去重与非法色过滤',
      '修复：分类胶囊转义用户自定义名称；强制下载取消防抖定时器避免旧快照反推；云端分类更新后即时刷新筛选与下拉框；待办分类名长度统一为 12 字'
    ]},
    { v: 'v1.8.1', d: '2026-12-25', items: [
      '新增：设置「视图」分区新增「分类管理」，支持新增/重命名/改色/删除分类，删除后该分类下待办归入第一项',
      '优化：年视图按高度贪心分列，消除空月份卡下方大片空白；月份胶囊头对齐手机端样式',
      '修复：年视图点月份卡头下钻不再误触任务行；分类删除后清除残留筛选态'
    ]},
    { v: 'v1.8.0', d: '2026-12-25', items: [
      '新增：设置「视图」分区新增「卡片视图」开关，开启后切换卡片式首页（星标 / 计划 / 已完成），侧栏导航同步换成三段菜单',
      '新增：新增「分类功能」开关，待办可归入 8 类，添加与编辑弹窗支持分类选择，与手机端 WebDAV 双向同步不丢字段',
      '新增：卡片视图支持分类胶囊筛选、两列卡片瀑布流、周/月/年/全部四种日历视图与已完成页',
      '优化：卡片视图沿用原桌面玻璃材质、配色、圆角与字号，只换布局不换设计语言',
      '修复：卡片视图与分类开关状态随窗口状态持久化，重启后保持'
    ]},
    { v: 'v1.7.1', d: '2026-12-20', items: [
      '后台降频：收起成贴边小条时停止云同步轮询与状态检查的网络请求，展开后立刻补一次同步',
      '换电脑后重建打包环境，安装包重新编译'
    ]},
    { v: 'v1.7.0', d: '2026-12-20', items: [
      '换电脑后重建打包环境，安装包重新编译，功能与 v1.6.9 一致',
      '集成测试改为显式等待 JS 桥接就绪，环境不兼容时给出明确提示、不再误报功能失败',
      '校正 README 中测试项数与安卓最低系统版本（API 24）的描述',
      '双端一致性巡检更新手机端顶栏计数断言，对齐 v1.0.4.7 起移除「未完成 N」计数框的设计'
    ]},
    { v: 'v1.6.9', d: '2026-12-16', items: [
      '隐藏任务栏图标时，右下角托盘图标随窗口常驻，随时可唤出',
      '托盘图标创建幂等，重复调用不会叠出多个图标',
      '修复 v1.6.8 隐藏任务栏图标后托盘图标没跟上、找不到程序的问题'
    ]},
    { v: 'v1.6.8', d: '2026-12-16', items: [
      '新增：隐藏 Windows 任务栏图标，待办只在托盘显示，点托盘图标唤出；设置页「窗口」组可切回',
      '任务栏显示偏好写入窗口状态，重启后保持；新开关沿用现有玻璃开关样式',
      '修复待办图标一直挂在任务栏、看着碍眼的问题'
    ]},
    { v: 'v1.6.7', d: '2026-12-10', items: [
      '云同步每 20 秒自动检查云端，手机上改了待办桌面端自动跟上',
      '手机版更新清单同步到 v1.0.4.8，桌面用户不会被引导下载旧 APK',
      '修复重装后设置页云同步账号密码框空白、密码框不回显的问题'
    ]},
    { v: 'v1.6.6', d: '2026-12-07', items: [
      '修复重装后云同步账号密码框空白：每次打开设置页都重新读取配置',
      '密码框恢复回显（显示为圆点），不再看着像密码丢了',
      '桥接还没注入时读到空配置，不再覆盖已经填好的输入框'
    ]},
    { v: 'v1.6.5', d: '2026-12-07', items: [
      '打开 exe 自动检查更新更可靠：两条启动路径都会触发、只查一次，读失败重试两次',
      '设置页新增「更新日志」入口，离线也能看每个版本改了什么',
      '云同步四个按钮精简成两个字'
    ]},
    { v: 'v1.6.4', d: '2026-12-07', items: [
      '新增：启动自动从云端拉取一次；填好 WebDAV 配置后立即拉取',
      '修复：重启 exe 后待办框空白；旧版升级丢云同步配置；导入备份可能上传旧数据',
      '优化：设置页不再明文回显密码；两端时间戳一致不再空推'
    ]},
    { v: 'v1.6.3', d: '2026-11-27', items: [
      '新增 WebDAV 云同步，与手机端共用 todos.json，两端数据互通',
      '密码 DPAPI 加密保存、覆盖前自动备份，误同步能找回',
      '修复测试连接误报 301、手动下载反向覆盖本地数据'
    ]}
  ];

  function openChangelog() {
    if (!el.logBody) return;
    el.logBody.textContent = '';
    CHANGELOG.forEach(function (e) {
      var box = document.createElement('div'); box.className = 'log-ver';
      var h = document.createElement('b'); h.textContent = e.v;
      var dt = document.createElement('i'); dt.textContent = e.d;
      var ul = document.createElement('ul');
      e.items.forEach(function (s) {
        var li = document.createElement('li');
        // 软件内弹窗用 textContent 渲染，不认 Markdown 的 ##；
        // 统一成【新增】/【优化】/【修复】（对齐 version.json 的 notes 与经验文档）
        li.textContent = s.replace(/^(新增|优化|修复)[：:]\s*/, '【$1】');
        ul.appendChild(li);
      });
      box.appendChild(h); box.appendChild(dt); box.appendChild(ul);
      el.logBody.appendChild(box);
    });
    el.logMask.hidden = false;
  }

  function checkUpdate(silent) {
    // 已经有一次在跑：不吞掉这次点击，而是等同一个结果。
    // 之前这里直接 return null —— 开机那次静默检查要跑好几秒，
    // 这段时间里点「检查更新」完全没反应，用户就会以为按钮坏了，连点好几下。
    if (updateState.checking && updateState.task) {
      if (!silent) {
        updateState.askResult = true;
        renderUpdateLabel();
      }
      return updateState.task;
    }

    updateState.askResult = updateState.askResult || !silent;
    setChecking(true);

    // 没拿到本地版本号就先补取。否则空版本会和任何远端版本比较，
    // 导致「明明是最新版却提示有新版本」的误报。
    var ready = currentVersion ? Promise.resolve() : initVersion();

    var task = ready.then(function () {
      if (!currentVersion) throw new Error('local version unknown');
      return fetchUpdateManifest();
    }).then(function (data) {
      updateState.manifest = data;
      updateState.latest = String(data.version);
      var newer = compareVer(data.version, currentVersion) > 0;
      var ask = updateState.askResult;
      updateState.askResult = false;

      setChecking(false);
      setUpdateBadge(newer);

      if (newer) {
        if (ask) {
          openUpdateDialog(data);
        } else if (shouldAutoPrompt(data.version) && !uiBusy()) {
          // 开机自动查到的：直接弹出来，别只闪一条提示（小卡片收起来时根本看不见）
          markAutoPrompted(data.version);
          openUpdateDialog(data);
        } else {
          toast('发现新版本 v' + data.version + '，进设置即可更新');
        }
      } else if (ask) {
        toast('已是最新版本 v' + currentVersion);
      }
      return data;
    }).catch(function (err) {
      var ask = updateState.askResult;
      updateState.askResult = false;
      setChecking(false);
      if (ask) {
        toast(currentVersion ? '检查失败，请检查网络' : '读不到版本号，请重启应用再试');
      }
      return null;
    });

    updateState.task = task;
    // 无论成败都要把 task 清掉，否则下一次检查会被当成「还在跑」
    task.then(function () {
      if (updateState.task === task) updateState.task = null;
    });
    return task;
  }

  /* ---------- 应用内更新：下载 + 进度 + 就地安装 ----------
     不再把用户甩到浏览器。下载在 Python 侧后台跑，这里只轮询进度；
     下完点「立即安装」→ 起一个分离进程跑安装包，自身退出让文件解锁。 */
  var updState = { data: null, timer: null, busy: false, done: false };

  function stopUpdatePoll() {
    if (updState.timer) {
      clearInterval(updState.timer);
      updState.timer = null;
    }
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function updateUrls(dl) {
    dl = dl || {};
    // 后端会并行探速、自动挑最快的那个下，这里把候选都给过去
    var list = Array.isArray(dl.mirrors) ? dl.mirrors.slice() : [];
    [dl.ghfast, dl.setup, dl.ghproxy, dl.github].forEach(function (u) { list.push(u); });
    var out = [];
    list.forEach(function (u) {
      if (u && out.indexOf(u) < 0) out.push(u);
    });
    // 版本号来自 Releases API 那一路时没有 downloads 字段，用默认镜像兜住
    if (!out.length) out = DEFAULT_MIRRORS.slice();
    return out;
  }

  function openUpdateDialog(data) {
    if (!el.updMask) return;
    updState.data = data;
    updState.done = false;
    updState.busy = false;
    stopUpdatePoll();

    el.updTitle.textContent = '发现新版本 v' + data.version;
    el.updNotes.textContent =
      '当前 v' + currentVersion + ' → 最新 v' + data.version +
      (data.notes ? '\n\n' + data.notes : '') +
      '\n\n下载完成后直接安装，待办与窗口位置都不受影响。';
    el.updBar.hidden = true;
    el.updFill.style.width = '0%';
    el.updPct.textContent = '0%';
    el.updSize.textContent = '';
    el.updHint.textContent = '';
    el.updHint.classList.remove('is-error');
    el.updOk.textContent = '立即更新';
    el.updOk.disabled = false;
    el.updCancel.textContent = '稍后';

    el.updMask.hidden = false;
    document.body.classList.add('upd-open');

    // 上一次已经把安装包下完了（用户点了「稍后」）就别再下一次 12MB：
    // 直接进「可安装」状态。
    callApi('get_download_progress').then(function (raw) {
      var st = parseState(raw);
      if (!st || st.state !== 'done' || !st.path) return;
      if (updState.data !== data || el.updMask.hidden) return;
      updState.done = true;
      updState.busy = false;
      el.updBar.hidden = false;
      el.updFill.style.width = '100%';
      el.updPct.textContent = '100%';
      el.updSize.textContent = fmtBytes(st.total || st.received || 0);
      el.updHint.classList.remove('is-error');
      el.updHint.textContent = '安装包已经下载好了，点「立即安装」即可（不用重新下载）。';
      el.updOk.textContent = '立即安装';
      el.updOk.disabled = false;
    });
  }

  function closeUpdateDialog() {
    stopUpdatePoll();
    if (el.updMask) el.updMask.hidden = true;
    document.body.classList.remove('upd-open');
    updState.busy = false;
    resetIdleTimer();
  }

  function applyUpdateProgress(st) {
    var pct = Number(st.percent || 0);
    el.updBar.hidden = false;
    el.updFill.style.width = pct + '%';
    el.updPct.textContent = pct + '%';
    var total = Number(st.total || 0);
    var got = Number(st.received || 0);
    el.updSize.textContent = fmtBytes(got) + (total ? ' / ' + fmtBytes(total) : '');

    if (st.state === 'done') {
      stopUpdatePoll();
      updState.busy = false;
      updState.done = true;
      el.updFill.style.width = '100%';
      el.updPct.textContent = '100%';
      el.updHint.classList.remove('is-error');
      el.updHint.textContent = '下载完成。点「立即安装」会覆盖升级，应用会自动重启。';
      el.updOk.textContent = '立即安装';
      el.updOk.disabled = false;
      el.updCancel.textContent = '稍后';
      return;
    }

    if (st.state === 'error') {
      stopUpdatePoll();
      updState.busy = false;
      el.updHint.classList.add('is-error');
      el.updHint.textContent = '下载失败：' + (st.error || '未知错误') + '，可以再试一次。';
      el.updOk.textContent = '重试';
      el.updOk.disabled = false;
      el.updCancel.textContent = '稍后';
      return;
    }

    if (st.state === 'downloading') {
      el.updHint.classList.remove('is-error');
      el.updHint.textContent = st.phase === 'probing'
        ? '正在挑最快的下载源…'
        : '正在下载安装包…';
    }
  }

  function startUpdateDownload() {
    if (updState.busy) return;
    updState.busy = true;
    el.updBar.hidden = false;
    el.updFill.style.width = '0%';
    el.updPct.textContent = '0%';
    el.updSize.textContent = '';
    el.updHint.classList.remove('is-error');
    el.updHint.textContent = '正在连接下载源…';
    el.updOk.textContent = '下载中…';
    el.updOk.disabled = true;
    el.updCancel.textContent = '取消';

    var urls = updateUrls(updState.data && updState.data.downloads);
    var payload = {
      urls: urls,
      sha256: (updState.data && updState.data.sha256) || ''
    };
    callApi('download_update', JSON.stringify(payload)).then(function (raw) {
      var r = parseState(raw);
      if (!r || !r.ok) {
        updState.busy = false;
        el.updHint.classList.add('is-error');
        el.updHint.textContent = '无法开始下载：' + ((r && r.error) || '未知错误');
        el.updOk.textContent = '重试';
        el.updOk.disabled = false;
        el.updCancel.textContent = '稍后';
        return;
      }
      stopUpdatePoll();
      updState.timer = setInterval(function () {
        callApi('get_download_progress').then(function (p) {
          var st = parseState(p);
          if (st) applyUpdateProgress(st);
        });
      }, 300);
    });
  }

  if (el.updOk) {
    el.updOk.addEventListener('click', function () {
      if (updState.done) {
        el.updOk.disabled = true;
        el.updOk.textContent = '正在安装…';
        el.updHint.classList.remove('is-error');
        el.updHint.textContent = '应用即将关闭，安装完成后会自动打开。';
        callApi('install_update');
        return;
      }
      startUpdateDownload();
    });
  }

  if (el.updCancel) {
    el.updCancel.addEventListener('click', function () {
      if (updState.busy) callApi('cancel_download');
      closeUpdateDialog();
    });
  }

  bindMaskTap(el.updMask, function () {
    if (updState.busy) callApi('cancel_download');
    closeUpdateDialog();
  });

  function initVersion() {
    return callApi('get_version').then(function (v) {
      if (v) {
        currentVersion = String(v);
        if (el.appVersion) el.appVersion.textContent = 'v' + currentVersion;
      }
      return currentVersion;
    });
  }

  if (el.menuUpdate) {
    el.menuUpdate.addEventListener('click', function () {
      // 正在检查：再点只是「我等这个结果」，界面已经显示「检查中…」
      if (updateState.checking) {
        updateState.askResult = true;
        renderUpdateLabel();
        return;
      }
      // 已经知道有新版本：直接用上次那份清单弹窗，不再等一轮网络
      if (updateState.hasUpdate && updateState.manifest) {
        openUpdateDialog(updateState.manifest);
        return;
      }
      checkUpdate(false);
    });
  }
  if (el.menuChangelog) el.menuChangelog.addEventListener('click', openChangelog);
  if (el.logClose) el.logClose.addEventListener('click', function () { el.logMask.hidden = true; });
  if (el.logMask) bindMaskTap(el.logMask, function () { el.logMask.hidden = true; });

  /* ---------- 备份 / 导入 ---------- */
  function backup() {
    var payload = JSON.stringify({ version: 3, todos: todos }, null, 2);
    var a = bridge();
    if (a && typeof a.export_backup === 'function') {
      callApi('export_backup', payload).then(function (path) {
        if (path && path !== '') toast('已导出到：' + String(path).split(/[\\/]/).pop());
        else toast('已取消导出');
      });
      return;
    }
    // 浏览器降级：直接下载
    try {
      var blob = new Blob([payload], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = 'todos-backup.json';
      link.click();
      URL.revokeObjectURL(url);
      toast('已导出备份');
    } catch (e) { toast('导出失败'); }
  }

  function restore() {
    var a = bridge();
    if (!a || typeof a.import_backup !== 'function') {
      toast('仅桌面版支持导入');
      return;
    }
    callApi('import_backup').then(function (raw) {
      if (!raw) { toast('已取消导入'); return; }
      var data = null;
      try { data = (typeof raw === 'string') ? JSON.parse(raw) : raw; } catch (e) { data = null; }
      if (!data) { toast('文件格式不正确'); return; }

      var incoming = Array.isArray(data) ? data : data.todos;
      if (!Array.isArray(incoming)) { toast('文件里没有待办数据'); return; }

      var go = todos.length
        ? askConfirm('覆盖当前待办？', '导入会替换当前的 ' + todos.length + ' 条待办，此操作不可撤销。', '导入')
        : Promise.resolve(true);

      go.then(function (ok) {
        if (!ok) return;
        // 备份文件可能来自旧版本或被手工改过，先过一遍清洗再进内存
        todos = normalizeTodos(incoming);
        render();
        toast('已导入 ' + todos.length + ' 条待办');
        // ★2026-12-07：必须等写盘完成再问是否上传。
        //   以前 save() 和「立即上传」并发，极端情况下推上去的还是旧数据。
        return save().then(function (saved) {
          if (saved === false) { warnSaveFailure(); return; }
          // 导入是「整份替换」，如果开了云同步又不推上去，下次拉取就会被云端旧数据覆盖回来。
          // 明确问一次，不要悄悄决定。
          return callApi('get_sync_state').then(function (raw) {
            var st = {};
            try { st = JSON.parse(raw || '{}'); } catch (e) { st = {}; }
            if (!st.ready) return;
            askConfirm('同步到云端？', '导入替换了全部待办。建议立即推到云端，否则下次拉取可能把云端旧数据覆盖回来。', '立即上传')
              .then(function (ok) { if (ok) callApi('sync_push').then(function (r2) {
                var rr = {}; try { rr = JSON.parse(r2 || '{}'); } catch (e) { rr = {}; }
                toast(rr.msg || '已上传');
              }); });
          }).catch(function () {});
        });
      });
    });
  }

  /* ---------- 事件绑定 ---------- */
  bindListDelegates();
  el.addBtn.addEventListener('click', addTodo);
  if (el.subAddBtn) el.subAddBtn.addEventListener('click', function () {
    // ★上面输完总任务后点「＋ 分项」：先建总任务，再直接给这个总任务加子任务
    var newId = el.inputText.value.trim() ? addTodo() : '';
    openSubtaskDialog(newId);
  });
  if (el.subClose) el.subClose.addEventListener('click', closeSubtaskDialog);
  if (el.subCancel) el.subCancel.addEventListener('click', closeSubtaskDialog);
  if (el.subSave) el.subSave.addEventListener('click', commitSubtaskDialog);
  if (el.subText) el.subText.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); commitSubtaskDialog(); }
  });
  if (el.subMask) bindMaskTap(el.subMask, closeSubtaskDialog);

  el.inputText.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); addTodo(); }
  });
  el.inputText.addEventListener('input', updateParseHint);

  el.inputDate.addEventListener('change', syncDateField);
  el.inputDate.addEventListener('input', syncDateField);

  var dateField = el.inputDate.closest('.date-field');
  if (dateField) {
    dateField.addEventListener('click', function (e) {
      if (e.target === el.clearDate || el.clearDate.contains(e.target)) return;
      if (typeof el.inputDate.showPicker === 'function') {
        try { el.inputDate.showPicker(); } catch (err) { /* 已打开时忽略 */ }
      }
    });
  }

  el.clearDate.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    el.inputDate.value = '';
    syncDateField();
  });

  el.prioritySeg.addEventListener('click', function (e) {
    var b = e.target.closest('.seg-btn');
    if (!b) return;
    composePriority = b.getAttribute('data-priority');
    syncSeg(el.prioritySeg, composePriority);
  });

  if (el.inputRepeat) {
    el.inputRepeat.addEventListener('change', function () {
      setComposeRepeat(el.inputRepeat.value);
      updateParseHint();
    });
  }

  el.editPrioritySeg.addEventListener('click', function (e) {
    var b = e.target.closest('.seg-btn');
    if (!b) return;
    editPriority = b.getAttribute('data-priority');
    syncSeg(el.editPrioritySeg, editPriority);
  });

  /* 编辑弹窗里的日期/时间：空值时把 yyyy/mm/dd、--:-- 藏掉 */
  function syncPlainEmpty() {
    [el.editDate, el.editTime].forEach(function (node) {
      if (!node) return;
      node.classList.toggle('is-empty', !node.value);
    });
  }
  [el.editDate, el.editTime].forEach(function (node) {
    if (!node) return;
    node.addEventListener('input', syncPlainEmpty);
    node.addEventListener('change', syncPlainEmpty);
  });

  el.modalClose.addEventListener('click', closeModal);
  el.editSave.addEventListener('click', saveEdit);
  el.editDelete.addEventListener('click', function () {
    if (editingId) { remove(editingId); closeModal(); }
  });

  bindMaskTap(el.modalMask, closeModal);

  el.editText.addEventListener('keydown', function (e) {
    // Enter 直接保存；想换行用 Shift+Enter
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
    if (e.key === 'Escape') {
      // 不 stop 的话会继续冒泡到 document，那里又关一次（两个退场定时器）
      e.preventDefault();
      e.stopPropagation();
      closeModal();
    }
  });

  if (el.parentHintClear) {
    el.parentHintClear.addEventListener('click', function () {
      activeParentId = '';
      syncParentHint();
      render();
      el.inputText.focus();
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && el.subMask && !el.subMask.hidden) {
      e.preventDefault();
      closeSubtaskDialog();
      return;
    }
    if (e.key === 'Escape' && activeParentId
        && el.modalMask.hidden && el.settingsPanel.hidden
        && (el.dlgMask ? el.dlgMask.hidden : true)
        && (el.logMask ? el.logMask.hidden : true)) {
      e.preventDefault();
      activeParentId = '';
      syncParentHint();
      render();
      return;
    }
    if (e.key === 'Escape' && el.logMask && !el.logMask.hidden) {
      e.preventDefault();
      el.logMask.hidden = true;
      return;
    }
    if (e.key === 'Escape' && el.ctxMenu && !el.ctxMenu.hidden) {
      closeCtxMenu();
      return;
    }
    if (e.key === 'Escape' && el.dlgMask && !el.dlgMask.hidden) {
      e.preventDefault();
      closeDialog(null);
      return;
    }
    if (e.key === 'Escape' && el.settingsPanel && !el.settingsPanel.hidden) {
      e.preventDefault();
      closeSettings();
      return;
    }
    if (e.key === 'Escape' && !el.modalMask.hidden) closeModal();
    if (e.key === 'Escape' && document.body.classList.contains('is-adding')) closeComposer();
    if (e.key === 'Escape' && el.updMask && !el.updMask.hidden) {
      if (updState.busy) callApi('cancel_download');
      closeUpdateDialog();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addTodo(); }
  });

  el.clearDoneBtn.addEventListener('click', clearDone);

  /* ---------- 设置页 ---------- */
  var settingsClosing = false;

  function openSettings() {
    if (!el.settingsPanel) return;
    settingsClosing = false;
    el.settingsPanel.classList.remove('is-closing');
    el.settingsPanel.hidden = false;
    document.body.classList.add('is-settings');
    renderSettings();
    // ★2026-12-07：每次打开都重读同步配置。
    //   脚本顶层那次调用时 pywebview 还没注入，读到的是空对象，
    //   之后永不刷新 ⇒ 设置页里账号密码框永远是空的（磁盘配置其实完好）。
    loadSyncConfig();
  }

  function closeSettings() {
    if (!el.settingsPanel || el.settingsPanel.hidden || settingsClosing) return;
    settingsClosing = true;
    document.body.classList.remove('is-settings');
    resetIdleTimer();
    // 放完退场动画再真正隐藏：直接 hidden 会「啪」一下消失，跟进场不对称
    el.settingsPanel.classList.add('is-closing');
    setTimeout(function () {
      settingsClosing = false;
      // 退场途中又被打开（点了返回立刻又进设置）就别藏了
      if (!el.settingsPanel.classList.contains('is-closing')) return;
      el.settingsPanel.classList.remove('is-closing');
      el.settingsPanel.hidden = true;
      // 下次进来从头看，别停在上次滚到的位置
      var body = el.settingsPanel.querySelector('.settings-body');
      if (body) body.scrollTop = 0;
    }, 175);
  }

  function renderSettings() {
    // 正在输入名字时不要覆盖：点旁边的开关也会触发 renderSettings，
    // 以前会把用户刚敲的字直接冲掉。
    if (el.setName && document.activeElement !== el.setName) {
      el.setName.value = winState.app_name || 'xixiの待办';
    }
    if (el.setSnap) el.setSnap.classList.toggle('is-on', winState.snap);
    if (el.setTop) el.setTop.classList.toggle('is-on', winState.on_top);
    if (el.setHideTaskbar) el.setHideTaskbar.classList.toggle('is-on', winState.hide_taskbar);
    if (el.setCollapse) el.setCollapse.classList.toggle('is-on', winState.collapse_min);
    if (el.setAutoCollapse) el.setAutoCollapse.classList.toggle('is-on', winState.auto_collapse);
    if (el.closeSeg) {
      var cbs = el.closeSeg.querySelectorAll('button');
      for (var k = 0; k < cbs.length; k++) {
        cbs[k].classList.toggle('is-active',
          cbs[k].getAttribute('data-close') === winState.close_action);
      }
    }
    if (el.setAutoStart) el.setAutoStart.classList.toggle('is-on', winState.autostart);
    if (el.setCardView) el.setCardView.classList.toggle('is-on', winState.card_view);
    if (el.setCategoryOn) el.setCategoryOn.classList.toggle('is-on', winState.category_on);
    if (el.sizeSeg) {
      var btns = el.sizeSeg.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('is-active',
          Number(btns[i].getAttribute('data-preset')) === winState.mini_preset);
      }
    }
    if (el.setCount) el.setCount.textContent = String(todos.length);
    var cc = $('catCount'); if (cc) cc.textContent = String(CATEGORIES.length);
  }

  if (el.btnSettings) el.btnSettings.addEventListener('click', openSettings);
  if (el.btnSettingsMini) el.btnSettingsMini.addEventListener('click', openSettings);
  if (el.setBack) el.setBack.addEventListener('click', closeSettings);

  /* ---------- 设置页：整行都能点开关 ----------
     开关本体只有 44×25，很多人习惯点行里的文字，点偏一点就没反应，
     看着就像「开关坏了」。把整行的点击都转给开关。 */
  document.querySelectorAll('.set-row').forEach(function (row) {
    var sw = row.querySelector('.switch');
    if (!sw) return;
    if (row.classList.contains('as-btn') || row.classList.contains('column')) return;
    row.classList.add('is-clickable');
    row.addEventListener('click', function (e) {
      // 点开关本身时交给它自己的 handler，别重复触发一次
      if (e.target.closest('.switch')) return;
      sw.click();
    });
  });

  /* ---------- 小卡片的「+」添加抽屉 ----------
     380 宽的小卡片里添加区常驻太占地，列表被压到只剩两三行。
     改成底部一颗「+」，点开才展开输入区，选完自动收起。 */
  function isMiniMode() {
    return document.body.classList.contains('mode-mini');
  }

  var composerFocusTimer = null;
  function openComposer() {
    if (!isMiniMode()) {
      if (el.inputText) el.inputText.focus();
      return;
    }
    document.body.classList.add('is-adding');
    // 抽屉从底部浮出，列表滚到底让最后一条不被挡住；
    // list-wrap 的 padding-bottom 有 0.2s 过渡，过渡结束后再补滚一次
    var wrap = el.list && el.list.parentElement;
    if (wrap) {
      wrap.scrollTop = wrap.scrollHeight;
      setTimeout(function () {
        if (document.body.classList.contains('is-adding') && wrap) wrap.scrollTop = wrap.scrollHeight;
      }, 240);
    }
    if (composerFocusTimer) clearTimeout(composerFocusTimer);
    composerFocusTimer = setTimeout(function () {
      composerFocusTimer = null;
      if (document.body.classList.contains('is-adding') && el.inputText) el.inputText.focus();
    }, 80);
  }

  function closeComposer() {
    if (composerFocusTimer) { clearTimeout(composerFocusTimer); composerFocusTimer = null; }
    document.body.classList.remove('is-adding');
    resetIdleTimer();
  }

  if (el.btnQuickAdd) {
    el.btnQuickAdd.addEventListener('click', function (e) {
      e.stopPropagation();
      if (document.body.classList.contains('is-adding')) closeComposer();
      else openComposer();
    });
  }

  // 点抽屉以外的地方就收起来（不设遮罩层，小卡片里遮罩会更压抑）
  document.addEventListener('mousedown', function (e) {
    if (!document.body.classList.contains('is-adding')) return;
    if (el.composer && el.composer.contains(e.target)) return;
    if (el.btnQuickAdd && el.btnQuickAdd.contains(e.target)) return;
    closeComposer();
  });

  function commitName() {
    var name = String(el.setName.value || '').trim().slice(0, 16);
    if (!name) { el.setName.value = winState.app_name || ''; return; }
    callApi('set_app_name', name).then(function (raw) {
      var st = parseState(raw);
      if (st) applyWindowState(st); else applyAppName(name);
      if (el.setName) el.setName.value = winState.app_name;
      toast('已重命名为「' + winState.app_name + '」');
    });
  }

  if (el.setNameSave) el.setNameSave.addEventListener('click', commitName);
  if (el.setName) {
    el.setName.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commitName(); }
    });
  }

  if (el.setSnap) {
    el.setSnap.addEventListener('click', function () {
      var next = !winState.snap;
      // 先翻转本地状态再发请求：响应回来越慢（要写盘再回传状态），
      // 越容易出现「连点两下只生效一次」—— 第二次点击读到的还是旧值。
      applySnap(next);
      renderSettings();
      callApi('set_snap', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applySnap(st.snap); else applySnap(next);
        renderSettings();
        // 注意：这里绝对不能立刻 snap_now()。
        // 一吸附就会触发 on_moved 的防抖判定，再叠上「贴边自动收起」，
        // 窗口会当场缩成小条、设置页跟着消失 —— 用户只会觉得开关「点不动」。
        // 吸附是拖动结束时的动作，不该由改设置触发。
        toast(next ? '自动贴边：开' : '自动贴边：关');
      });
    });
  }

  if (el.setCollapse) {
    el.setCollapse.addEventListener('click', function () {
      var next = !winState.collapse_min;
      // 两个收边开关互斥：本地也要立刻同步，否则接着点另一个会读到旧值
      winState.collapse_min = next;
      if (next) winState.auto_collapse = false;
      renderSettings();
      callApi('set_collapse_min', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applyWindowState(st); else { winState.collapse_min = next; renderSettings(); }
        toast(next ? '最小化时收进边缘（已关掉拖边自动收起）'
                   : '最小化时不再收边');
      });
    });
  }

  if (el.setAutoCollapse) {
    el.setAutoCollapse.addEventListener('click', function () {
      var next = !winState.auto_collapse;
      winState.auto_collapse = next;
      if (next) winState.collapse_min = false;
      renderSettings();
      callApi('set_auto_collapse', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applyWindowState(st); else { winState.auto_collapse = next; renderSettings(); }
        toast(next ? '拖到边缘松手就收进边缘（已关掉最小化收边）'
                   : '贴边只吸附，不自动收起');
      });
    });
  }

  if (el.closeSeg) {
    el.closeSeg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-close]');
      if (!b) return;
      var val = b.getAttribute('data-close');
      callApi('set_close_action', val).then(function (raw) {
        var st = parseState(raw);
        if (st) applyWindowState(st);
        renderSettings();
        toast(val === 'tray' ? '关闭按钮改为收进托盘' : '关闭按钮改为退出应用');
      });
    });
  }

  if (el.setAutoStart) {
    el.setAutoStart.addEventListener('click', function () {
      var next = !winState.autostart;
      callApi('set_autostart', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applyWindowState(st);
        renderSettings();
        // 写注册表可能被安全软件拦掉，开关会原地不动。
        // 这种情况必须说清楚，否则用户只会觉得「点了没反应」。
        if (winState.autostart !== next) {
          toast('设置失败，可能被安全软件拦截');
          return;
        }
        toast(next ? '已开启开机自启动' : '已关闭开机自启动');
      });
    });
  }

  if (el.setHideTaskbar) {
    el.setHideTaskbar.addEventListener('click', function () {
      var next = !winState.hide_taskbar;
      winState.hide_taskbar = next;
      renderSettings();
      callApi('toggle_hide_taskbar').then(function (raw) {
        var st = parseState(raw);
        if (st && typeof st.hide_taskbar === 'boolean') winState.hide_taskbar = st.hide_taskbar;
        renderSettings();
        toast(winState.hide_taskbar ? '已隐藏任务栏图标，从托盘唤出' : '已显示任务栏图标');
      });
    });
  }

  if (el.setTop) {
    el.setTop.addEventListener('click', function () {
      var next = !winState.on_top;
      applyOnTop(next);
      renderSettings();
      callApi('set_on_top', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applyOnTop(st.on_top); else applyOnTop(next);
        renderSettings();
        toast(winState.on_top ? '已置顶' : '已取消置顶');
      });
    });
  }

  if (el.setCardView) {
    el.setCardView.addEventListener('click', function () {
      var next = !winState.card_view;
      winState.card_view = next;
      renderSettings();
      applyViewMode();
      callApi('set_card_view', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st && typeof st.card_view === 'boolean') winState.card_view = st.card_view;
        renderSettings();
        applyViewMode();
        toast(next ? '已切换卡片视图' : '已恢复原界面');
      });
    });
  }

  if (el.setCategoryOn) {
    el.setCategoryOn.addEventListener('click', function () {
      var next = !winState.category_on;
      winState.category_on = next;
      renderSettings();
      applyViewMode();
      callApi('set_category_on', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st && typeof st.category_on === 'boolean') winState.category_on = st.category_on;
        renderSettings();
        applyViewMode();
        toast(next ? '分类已开启' : '分类已关闭');
      });
    });
  }

  if (el.sizeSeg) {
    el.sizeSeg.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-preset]');
      if (!b) return;
      var idx = Number(b.getAttribute('data-preset'));
      callApi('set_mini_preset', idx).then(function (raw) {
        var st = parseState(raw);
        if (st) applyPreset(st.mini_preset === undefined ? idx : st.mini_preset);
        renderSettings();
        toast('小卡片尺寸：' + presetName(idx));
      });
    });
  }

  if (el.menuQuit) {
    el.menuQuit.addEventListener('click', function () {
      askConfirm('退出应用？', '退出后待办都还在，下次打开继续。', '退出')
        .then(function (ok) { if (ok) flushAndClose(); });
    });
  }

  if (el.menuBackup) el.menuBackup.addEventListener('click', backup);
  if (el.menuRestore) el.menuRestore.addEventListener('click', restore);

  // ---------- 云同步：与手机端共用 todos.json ----------
  var syncBusy = false;

  function syncStatusText(st) {
    if (!st) return '未配置';
    if (st.state === 'pushing') return '正在上传…';
    if (st.state === 'pulling') return '正在拉取…';
    if (st.state === 'error') return '同步失败：' + String(st.msg || '').slice(0, 18);
    if (st.state === 'conflict') return '同步冲突，待处理';
    if (st.state === 'ok' && st.at) {
      var d = new Date(st.at);
      var hh = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
      return '上次同步 ' + hh + (st.msg ? ' · ' + String(st.msg).slice(0, 12) : '');
    }
    return st.ready ? '已配置（改动自动上传）' : '未配置';
  }

  function refreshSyncState() {
    if (!el.syncStatus) return;
    callApi('get_sync_state').then(function (raw) {
      var st = {};
      try { st = JSON.parse(raw || '{}'); } catch (e) { st = {}; }
      el.syncStatus.textContent = syncStatusText(st);
      el.syncStatus.classList.toggle('is-error', st.state === 'error');
    }).catch(function () {});
  }

  /** 同步结果落地：待办有变化重读待办，分类有变化重读分类定义；冲突时让用户选保留哪边。 */
  var syncConflictShowing = false;
  function applySyncResult(r) {
    var tasks = [];
    if (r && r.changed) {
      tasks.push(load().then(function (data) {
        if (!data.todos) return;  // 读失败别把界面刷空
        todos = normalizeTodos(data.todos);
        render();
      }));
    }
    if (r && r.catChanged) tasks.push(loadCategoriesFromApi());
    // 手机和电脑同时改过：不静默覆盖，给一次明确选择
    if (r && r.conflict && !syncConflictShowing) {
      syncConflictShowing = true;
      askConfirm(
        '发现同步冲突',
        '手机和电脑同时修改了待办，已暂停自动覆盖，两边数据都还在。\n'
          + '「确定」= 保留电脑版并上传到云端；「取消」= 用云端版本覆盖电脑版。',
        '保留电脑版'
      ).then(function (keepLocal) {
        syncConflictShowing = false;
        var api = keepLocal ? 'sync_push' : 'sync_pull';
        var arg = keepLocal ? '' : '1';
        return callApi(api, arg).then(function (raw) {
          var res = {};
          try { res = JSON.parse(raw || '{}'); } catch (e) { res = {}; }
          return applySyncResult(res);
        });
      }).then(function () { refreshSyncState(); })
        .catch(function () { syncConflictShowing = false; refreshSyncState(); });
    }
    return Promise.all(tasks);
  }

  /** 启动 / 保存配置后自动拉一次。force=0 走「谁新用谁」，不会用云端旧数据盖掉本地新数据。 */
  function autoSyncPull() {
    return callApi('get_sync_state').then(function (raw) {
      var st = {};
      try { st = JSON.parse(raw || '{}'); } catch (e) { st = {}; }
      if (!st.ready) return;
      return callApi('sync_pull', '0').then(function (raw2) {
        var r = {};
        try { r = JSON.parse(raw2 || '{}'); } catch (e) { r = {}; }
        return applySyncResult(r);
      }).catch(function () {});
    }).catch(function () {}).then(function () { refreshSyncState(); });
  }

  // pywebviewready 和轮询都会触发启动流程，自动拉取只做一次。
  var autoSynced = false;
  function autoSyncPullOnce() {
    if (autoSynced || !bridge()) return;
    autoSynced = true;
    autoSyncPull();
  }

  /* ★2026-12-10 周期性自动拉取（用户：「手机上改了，桌面端没动静」）。
     原来只在启动/保存配置时拉一次（autoSynced 一辈子只跑一次），桌面端开着不动
     就永远不知道手机改了什么 —— 必须手动点「从云端下载」或重启。
     每 20 秒看一眼云端：只在窗口可见、没在编辑、没在手动同步时拉；
     只有真的有变更（r.changed）才重新读盘+渲染，避免无谓闪烁。
     走 sync_pull('0') 的「谁新用谁」口径，后端 net_lock 保证跟自动 push 串行；
     极端情况本地新时会反推一次，幂等无害。 */
  var syncPollingStarted = false;
  /** 云同步轮询单次动作。收起/后台时不发网络请求，展开时由 applyCollapsed 立即补一次。 */
  function pollSyncOnce() {
    if (!bridge()) return;
    if (document.hidden) return;              // 窗口不可见不打扰
    if (winState.collapsed) return;           // ★收起成小条时不做网络往返（后台降频）
    if (syncBusy || editingId) return;        // 正在同步/正在编辑不打断
    callApi('get_sync_state').then(function (raw) {
      var st = {};
      try { st = JSON.parse(raw || '{}'); } catch (e) { return; }
      if (!st.ready) return;
      return callApi('sync_poll', '').then(function (raw2) {
        var r = {};
        try { r = JSON.parse(raw2 || '{}'); } catch (e) { return; }
        return applySyncResult(r);
      });
    }).catch(function () {});
  }
  function startSyncPolling() {
    if (syncPollingStarted) return;   // 两条启动路径都调，只能有一个定时器
    syncPollingStarted = true;
    setInterval(pollSyncOnce, 20000);
  }

  function loadSyncConfig() {
    if (!el.syncUrl) return;
    callApi('get_sync_config').then(function (raw) {
      var cfg = {};
      try { cfg = JSON.parse(raw || '{}'); } catch (e) { cfg = {}; }
      // ★读不到配置时不要清空输入框：脚本顶层那次调用早于桥接注入，
      //   拿到的 cfg 是 {}，直接赋值会把用户已经填好的内容抹掉。
      if (cfg.url !== undefined) el.syncUrl.value = cfg.url || '';
      if (cfg.user !== undefined) el.syncUser.value = cfg.user || '';
      // ★2026-12-07：恢复回显。之前留空导致用户重装后以为密码丢了。
      //   密码框是 type=password，界面上显示圆点，不会明文暴露在屏幕上。
      if (cfg.password !== undefined) el.syncPass.value = cfg.password || '';
      el.syncPass.placeholder = cfg.hasPassword ? '已保存，留空表示不修改' : '应用密码（不是登录密码）';
      refreshSyncState();
    }).catch(function () { el.syncStatus.textContent = '读取配置失败'; });
  }

  if (el.syncSave) el.syncSave.addEventListener('click', function () {
    var payload = JSON.stringify({
      url: el.syncUrl.value, user: el.syncUser.value, password: el.syncPass.value
    });
    callApi('set_sync_config', payload).then(function (raw) {
      var r = {};
      try { r = JSON.parse(raw || '{}'); } catch (e) { r = {}; }
      toast(r.msg || '已保存');
      refreshSyncState();
      // ★2026-12-07：配好就拉一次。以前只测连接，界面还是本地旧数据，
      //   用户以为已经同步了，其实还得手动点「从云端下载」。
      if (r.ok) autoSyncPull();
    }).catch(function () { toast('保存配置失败'); });
  });

  if (el.syncTest) el.syncTest.addEventListener('click', function () {
    if (syncBusy) return;
    syncBusy = true;
    el.syncStatus.textContent = '正在测试…';
    callApi('sync_test').then(function (raw) {
      var r = {};
      try { r = JSON.parse(raw || '{}'); } catch (e) { r = {}; }
      toast(r.msg || (r.ok ? '连接正常' : '连接失败'));
      syncBusy = false;
      refreshSyncState();
    }).catch(function () { syncBusy = false; el.syncStatus.textContent = '测试失败'; });
  });

  if (el.syncDown) el.syncDown.addEventListener('click', function () {
    if (syncBusy) return;
    syncBusy = true;
    el.syncStatus.textContent = '正在拉取…';
    // ★手动点「从云端下载」= 强制用云端覆盖本地，不做时间戳反推
    callApi('sync_pull', '1').then(function (raw) {
      var r = {};
      try { r = JSON.parse(raw || '{}'); } catch (e) { r = {}; }
      syncBusy = false;
      toast(r.msg || '拉取完成');
      // ★关键：以前只调 load() 不接结果，界面还是旧数据，看着像没同步。
      if (r.changed || r.catChanged) applySyncResult(r).then(refreshSyncState);
      else refreshSyncState();
    }).catch(function () { syncBusy = false; el.syncStatus.textContent = '拉取失败'; });
  });

  if (el.syncUp) el.syncUp.addEventListener('click', function () {
    if (syncBusy) return;
    syncBusy = true;
    el.syncStatus.textContent = '正在上传…';
    callApi('sync_push').then(function (raw) {
      var r = {};
      try { r = JSON.parse(raw || '{}'); } catch (e) { r = {}; }
      syncBusy = false;
      toast(r.msg || '上传完成');
      if (r.catChanged) applySyncResult(r).then(refreshSyncState);
      else refreshSyncState();
    }).catch(function () { syncBusy = false; el.syncStatus.textContent = '上传失败'; });
  });

  // 打开设置页时读一次配置（不每次重建 DOM，幂等）
  loadSyncConfig();

  if (el.menuClearDone) {
    el.menuClearDone.addEventListener('click', function () {
      var finished = todos.filter(function (t) { return t.done; }).length;
      if (!finished) { toast('没有已完成的待办'); return; }
      askConfirm('清除已完成？', '将删除 ' + finished + ' 项已完成的待办，此操作不可撤销。', '清除')
        .then(function (ok) { if (ok) clearDone(); });
    });
  }

  // 拖动标题栏结束后触发一次吸附（pywebview 的拖动在前端收不到结束事件，
  // 但 mouseup 是可以监听的，借此得知“拖完了”）
  // 拖动是 JS 逐帧调 move 模拟的，拖到一半停手超过 0.45s 会被后端当成
  // 「拖完了」直接吸到边上。所以按住时先关掉吸附判定，松手再补一次吸附。
  var dragRegion = document.querySelector('.pywebview-drag-region');
  var draggingNow = false;
  if (dragRegion) {
    dragRegion.addEventListener('mousedown', function () {
      draggingNow = true;
      callApi('set_dragging', '1');
    });
  }
  document.addEventListener('mouseup', function () {
    // 只有真的从标题栏按下过才收尾，否则每次点按钮都会触发一次吸附
    if (!draggingNow) return;
    draggingNow = false;
    callApi('set_dragging', '').then(function () {
      if (!winState.snap) return;
      // 松手后这一刻才真正决定窗口命运：只是吸边，还是直接收成小条。
      // 后端把结论放在返回值里，前端必须照着切 UI —— 否则窗口变成
      // 104x20，页面还按 380x560 排版，整块界面就被压扁了。
      setTimeout(function () {
        callApi('snap_now').then(function (raw) {
          var st = parseState(raw);
          if (st) applyWindowState(st);
        });
      }, 60);
    });
  });

  /* ---------- 右下角自由缩放 ---------- */
  // 无边框窗口没有系统边框，用户没法拖边改大小。
  // 这里用右下角手柄 + screenX/screenY（屏幕绝对坐标）计算位移：
  // 用屏幕坐标而不是 clientX，是因为窗口自身在变尺寸，页面坐标会跟着漂移。
  var rz = null;

  function onResizeMove(e) {
    if (!rz) return;
    var w = Math.max(300, Math.round(rz.w + (e.screenX - rz.sx)));
    var h = Math.max(400, Math.round(rz.h + (e.screenY - rz.sy)));
    var now = Date.now();
    if (now - rz.tick < 26) return;
    rz.tick = now;
    rz.last = [w, h];
    callApi('resize_window', [w, h]);
  }

  function endResize() {
    if (!rz) return;
    var last = rz.last;
    rz = null;
    document.body.classList.remove('is-resizing');
    window.removeEventListener('mousemove', onResizeMove);
    var done = last ? callApi('resize_window', [last[0], last[1]]) : Promise.resolve(null);
    done.then(function () { return callApi('finish_resize'); }).then(function (raw) {
      var st = parseState(raw);
      if (st) applyWindowState(st);
    });
  }

  if (el.resizeGrip) {
    el.resizeGrip.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      rz = {
        sx: e.screenX,
        sy: e.screenY,
        w: window.innerWidth,
        h: window.innerHeight,
        tick: 0,
        last: null
      };
      document.body.classList.add('is-resizing');
      window.addEventListener('mousemove', onResizeMove);
      window.addEventListener('mouseup', endResize, { once: true });
    });
  }

  /* ---------- 筛选（侧边栏与迷你胶囊共用同一状态） ---------- */
  function syncNavActive() {
    var all = document.querySelectorAll('[data-filter]');
    for (var i = 0; i < all.length; i++) {
      all[i].classList.toggle('is-active', all[i].getAttribute('data-filter') === filter);
    }
    var ct = document.querySelectorAll('[data-cardtab]');
    for (var j = 0; j < ct.length; j++) {
      ct[j].classList.toggle('is-active', ct[j].getAttribute('data-cardtab') === cardTab);
    }
  }

  // 列表滚回顶部：切到条目更少的筛选时，旧滚动位置会留着，
  // 用户看到的是一片空白，还以为这个筛选里没东西
  function scrollListTop() {
    var wrap = el.list.parentElement;
    if (wrap) wrap.scrollTop = 0;
  }

  document.querySelectorAll('[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = btn.getAttribute('data-filter');
      if (next === filter) return;
      filter = next;
      syncNavActive();
      scrollListTop();
      render({ skipFlip: true });
    });
  });

  /* ---------- 窗口控制 ---------- */
  var winState = {
    mode: 'mini', on_top: true, snap: true, hide_taskbar: true,
    app_name: 'xixiの待办', mini_preset: 1,
    collapsed: false, collapse_edge: '',
    collapse_min: true, auto_collapse: false,
    close_action: 'quit', autostart: false,
    card_view: false, category_on: true
  };

  var SIZE_NAMES = ['紧凑', '标准', '宽大'];

  function presetName(idx) {
    return SIZE_NAMES[idx] || '自定义';
  }

  function parseState(raw) {
    if (!raw) return null;
    try {
      var st = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return (st && typeof st === 'object') ? st : null;
    } catch (e) { return null; }
  }

  function applyAppName(name) {
    if (!name) return;
    winState.app_name = name;
    // 小卡片标题与侧边栏标题联动（窗口标题由 Python 侧同步）
    var miniTitle = document.querySelector('.minibar-title');
    if (miniTitle) miniTitle.textContent = name;
    var brand = document.querySelector('.brand-text h1');
    if (brand) brand.textContent = name;
    if (el.inputText) {
      el.inputText.placeholder = '添加待办…';
    }
  }

  function applySnap(on) {
    winState.snap = !!on;
    if (el.setSnap) el.setSnap.classList.toggle('is-on', winState.snap);
  }

  function applyPreset(idx) {
    var changed = winState.mini_preset !== idx;
    winState.mini_preset = idx;
    if (el.sizeSeg) {
      var bs = el.sizeSeg.querySelectorAll('button');
      for (var i = 0; i < bs.length; i++) {
        bs[i].classList.toggle('is-active',
          Number(bs[i].getAttribute('data-preset')) === idx);
      }
    }
    if (changed) flashSwitch();
  }

  function applyWindowState(st) {
    if (!st) return;
    // 这四个开关的状态也必须同步进来。
    // 之前只应用 mode/on_top/snap/preset/name/collapsed，
    // 结果 setAutoCollapse / setCollapse / setCloseAction / setAutoStart
    // 在点完之后 renderSettings() 读到的还是旧值，开关看上去「点不动」。
    if (typeof st.collapse_min === 'boolean') winState.collapse_min = st.collapse_min;
    if (typeof st.auto_collapse === 'boolean') winState.auto_collapse = st.auto_collapse;
    if (typeof st.close_action === 'string') winState.close_action = st.close_action;
    if (typeof st.autostart === 'boolean') winState.autostart = st.autostart;
    if (typeof st.hide_taskbar === 'boolean') winState.hide_taskbar = st.hide_taskbar;
    if (typeof st.card_view === 'boolean') winState.card_view = st.card_view;
    if (typeof st.category_on === 'boolean') winState.category_on = st.category_on;

    applyViewMode();
    applyMode(st.mode === 'full' ? 'full' : 'mini');
    applyOnTop(st.on_top);
    applySnap(st.snap);
    applyPreset(st.mini_preset === undefined ? 1 : st.mini_preset);
    applyAppName(st.app_name);
    applyCollapsed(st.collapsed, st.collapse_edge);
    renderSettings();
  }

  var modeSwitchTimer = null;

  /** 窗口几何被系统瞬间改掉时，页面这侧补一个极短淡入，切换不至于太生硬。 */
  function flashSwitch() {
    document.body.classList.remove('just-switched');
    void document.body.offsetWidth;
    document.body.classList.add('just-switched');
    if (modeSwitchTimer) clearTimeout(modeSwitchTimer);
    modeSwitchTimer = setTimeout(function () {
      document.body.classList.remove('just-switched');
    }, 260);
  }

  function applyMode(mode) {
    var changed = winState.mode !== mode;
    winState.mode = mode;
    var isMini = mode === 'mini';
    document.body.classList.toggle('mode-mini', isMini);
    document.body.classList.toggle('mode-full', !isMini);
    if (!isMini) closeComposer();
    if (el.btnMode) el.btnMode.title = isMini ? '切换到完整视图' : '收成桌面小卡片';
    syncMiniTabs();
    syncNavActive();

    // 只在真的换模式时播，syncWindowState 重复应用同一模式不该闪
    if (changed) flashSwitch();
  }

  function applyOnTop(onTop) {
    winState.on_top = !!onTop;
    if (el.btnPin) {
      el.btnPin.classList.toggle('is-on', winState.on_top);
      el.btnPin.title = winState.on_top ? '取消置顶' : '置顶到最前';
    }
    if (el.setTop) el.setTop.classList.toggle('is-on', winState.on_top);
  }

  function applyCollapsed(collapsed, edge) {
    var on = !!collapsed;
    winState.collapsed = on;
    winState.collapse_edge = edge || '';
    var vertical = on && (edge === 'left' || edge === 'right');
    var horizontal = on && (edge === 'top' || edge === 'bottom');
    document.body.classList.toggle('is-collapsed', on);
    document.body.classList.toggle('collapsed-v', vertical);
    document.body.classList.toggle('collapsed-h', horizontal);
    if (el.collapsedMark) el.collapsedMark.hidden = !on;
    // 收边时把设置页和添加抽屉一起收掉：否则展开回来还停在半开的抽屉，
    // 用户以为界面卡住了
    if (on) { closeSettings(); closeComposer(); }
    // 展开回来重新开始空闲计时；收起时自然停表
    if (!on) {
      resetIdleTimer();
      // ★收起期间跳过了云同步轮询，展开后立刻补一次，手机上改的待办马上跟上
      pollSyncOnce();
    }
  }

  function expandFromEdge() {
    if (!winState.collapsed || winState.expanding) return;
    winState.expanding = true;
    // 先同步置位：不要在等后端返回的这段时间里，
    // 让冒泡上来的 click 再触发一次展开
    winState.collapsed = false;
    callApi('expand_window').then(function (raw) {
      winState.expanding = false;
      var st = parseState(raw);
      if (st) applyWindowState(st);
    });
  }

  function syncWindowState() {
    callApi('get_window_state').then(function (raw) {
      var st = parseState(raw);
      if (st) applyWindowState(st);
      resetIdleTimer();
    });
  }

  function initWindowUi() {
    applyMode(window.innerWidth < 720 ? 'mini' : 'full');
    // 这里通常还拿不到桥接（app.js 跑得比 pywebview 注入早），
    // 真正的同步由 start() 里桥接就绪后的那次负责。
    syncWindowState();
  }

  /* ---------- 空闲自动收起 ----------
     小卡片放在桌角不动，就该自己缩成三个点，别一直摊在那儿占地。
     任何鼠标移动/按键/滚轮都算「还在用」，重新计时；
     设置页、编辑弹窗、添加抽屉、更新面板开着时不算空闲。 */
  var idleTimer = null;
  var IDLE_COLLAPSE_MS = 10000;

  function canIdleCollapse() {
    if (!isMiniMode() || winState.collapsed) return false;
    if (el.settingsPanel && !el.settingsPanel.hidden) return false;
    if (el.modalMask && !el.modalMask.hidden) return false;
    if (el.updMask && !el.updMask.hidden) return false;
    if (el.dlgMask && !el.dlgMask.hidden) return false;
    if (document.body.classList.contains('is-adding')) return false;
    if (document.body.classList.contains('is-resizing')) return false;
    return true;
  }

  function resetIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (!canIdleCollapse()) return;
    idleTimer = setTimeout(function () {
      idleTimer = null;
      if (!canIdleCollapse()) return;
      callApi('collapse_now').then(function (raw) {
        var st = parseState(raw);
        if (st) applyWindowState(st);
      });
    }, IDLE_COLLAPSE_MS);
  }

  // mousemove 在 WebView2 里能到 60~120Hz，每次都 clear/set 一个 10 秒定时器
  // 纯属白费。400ms 内只认第一次，空闲判定最多差 0.4 秒，没人感觉得到。
  var lastActivity = 0;
  function onActivity() {
    var now = Date.now();
    if (now - lastActivity < 400) return;
    lastActivity = now;
    resetIdleTimer();
  }
  ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, onActivity, { passive: true });
  });

  /* ---------- 兜底轮询：后端自己收起时前端也得知道 ----------
     拖动时鼠标滑出窗口，前端收不到 mouseup，自动收起就只能由后端的
     防抖线程完成 —— 那条路没有返回值。这里对一下状态，别让页面
     还按卡片尺寸排版、窗口却已经缩成 20px 的缝。
     只在「贴边自动收起」开着时才需要（其它路径都有返回值）。 */
  setInterval(function () {
    if (!winState.auto_collapse) return;
    if (winState.collapsed) return;  // ★已收起就不用反复对状态（收起态由点击/快捷键主动解除）
    callApi('get_collapsed_state').then(function (raw) {
      var st = parseState(raw);
      if (!st) return;
      var on = !!st.collapsed;
      var edge = st.collapse_edge || '';
      if (on === !!winState.collapsed && (!on || edge === winState.collapse_edge)) return;
      applyCollapsed(on, edge);
    });
  }, 700);

  if (el.btnMode) {
    el.btnMode.addEventListener('click', function () {
      var next = (winState.mode === 'mini') ? 'full' : 'mini';
      callApi('set_mode', next).then(function (raw) {
        var st = parseState(raw);
        // 整份状态一起应用：以前只切了样式，收起标记等字段会留在旧值
        if (st) applyWindowState(st);
        else applyMode(next);
      });
    });
  }

  if (el.btnPin) {
    el.btnPin.addEventListener('click', function () {
      var next = !winState.on_top;
      applyOnTop(next);
      callApi('set_on_top', next ? '1' : '').then(function (raw) {
        var st = parseState(raw);
        if (st) applyOnTop(st.on_top); else applyOnTop(next);
        toast(winState.on_top ? '已置顶' : '已取消置顶');
      });
    });
  }

  if (el.btnMin) {
    el.btnMin.addEventListener('click', function () {
      callApi('minimize_window').then(function (raw) {
        var st = parseState(raw);
        // 收边开关打开时后端返回收起状态；关掉则返回空（走系统最小化）
        if (st && st.collapsed) {
          applyWindowState(st);
          return;
        }
        if (st) applyWindowState(st);
      });
    });
  }

  if (el.collapsedMark) {
    el.collapsedMark.addEventListener('click', expandFromEdge);
  }
  document.addEventListener('click', function () {
    if (winState.collapsed) expandFromEdge();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && winState.collapsed) { e.preventDefault(); expandFromEdge(); }
  });

  if (el.btnClose) {
    el.btnClose.addEventListener('click', flushAndClose);
  }


  /* ---------- 分类管理弹窗 ---------- */
  var catEditIdx = -1;      // -1=关，>=0=编辑，999=新增
  var catDraftColor = CATEGORY_SWATCHES[0];
  var catPendingDel = -1;
  function openCatManager() {
    catEditIdx = -1; catPendingDel = -1;
    el.catMask.hidden = false;
    renderCatManager();
  }
  function closeCatManager() {
    el.catMask.hidden = true;
    catEditIdx = -1; catPendingDel = -1;
  }
  function renderCatManager() {
    if (!el.catList) return;
    el.catList.innerHTML = '';
    CATEGORIES.forEach(function (c, i) {
      var row = document.createElement('div');
      row.className = 'cat-manage-row';
      row.innerHTML = '<span class="cat-dot" style="background:' + c.color + '"></span>'
        + '<span class="cm-name"></span>';
      row.querySelector('.cm-name').textContent = c.name;
      var edit = document.createElement('button');
      edit.className = 'cm-edit'; edit.type = 'button'; edit.textContent = '编辑';
      edit.addEventListener('click', function () {
        catEditIdx = i; catPendingDel = -1;
        catDraftColor = c.color;
        el.catName.value = c.name;
        el.catFormTitle.textContent = '编辑分类';
        el.catForm.hidden = false;
        renderCatSwatches();
      });
      var del = document.createElement('button');
      del.className = 'cm-del'; del.type = 'button';
      del.textContent = catPendingDel === i ? '确认删除？' : '删除';
      del.addEventListener('click', function () {
        if (CATEGORIES.length <= 1) { toast('至少保留一个分类'); return; }
        if (catPendingDel !== i) { catPendingDel = i; renderCatManager(); return; }
        var removed = CATEGORIES.splice(i, 1)[0];
        var fallback = (CATEGORIES[0] || DEFAULT_CATEGORIES[0]).name;
        var n = 0;
        todos.forEach(function (t) {
          if (t.category === removed.name) { t.category = ''; n++; }
        });
        saveCategories(CATEGORIES);
        save(); render(); renderSettings();
        catPendingDel = -1; catEditIdx = -1;
        el.catForm.hidden = true;
        renderCatManager();
        toast('已删除「' + removed.name + '」' + (n ? '，' + n + ' 条待办归入「' + fallback + '」' : ''));
      });
      row.appendChild(edit); row.appendChild(del);
      el.catList.appendChild(row);
    });
    var cc = $('catCount'); if (cc) cc.textContent = String(CATEGORIES.length);
    renderCatSwatches();
  }
  function renderCatSwatches() {
    if (!el.catColors) return;
    el.catColors.innerHTML = '';
    CATEGORY_SWATCHES.forEach(function (hex) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-swatch' + (catDraftColor.toLowerCase() === hex.toLowerCase() ? ' is-active' : '');
      b.style.background = hex;
      b.addEventListener('click', function () { catDraftColor = hex; renderCatSwatches(); });
      el.catColors.appendChild(b);
    });
  }
  function commitCatDraft() {
    var name = (el.catName.value || '').trim().slice(0, 12);
    if (!name) { toast('分类名不能为空'); return; }
    if (CATEGORIES.some(function (c, i) { return c.name === name && i !== catEditIdx; })) {
      toast('已有同名分类'); return;
    }
    if (catEditIdx === 999) CATEGORIES.push({ name: name, color: catDraftColor });
    else if (catEditIdx >= 0) {
      var oldName = CATEGORIES[catEditIdx].name;
      CATEGORIES[catEditIdx] = { name: name, color: catDraftColor };
      if (oldName !== name) {
        todos.forEach(function (t) { if (t.category === oldName) t.category = name; });
        save(); render();
      }
    }
    saveCategories(CATEGORIES);
    catEditIdx = -1; catPendingDel = -1;
    el.catForm.hidden = true;
    renderCatManager();
    toast('分类已保存');
  }

  if (el.menuCategories) el.menuCategories.addEventListener('click', openCatManager);
  if (el.catClose) el.catClose.addEventListener('click', closeCatManager);
  if (el.catDone) el.catDone.addEventListener('click', function () {
    closeCatManager(); renderSettings();
  });
  if (el.catAdd) el.catAdd.addEventListener('click', function () {
    catEditIdx = 999; catPendingDel = -1;
    catDraftColor = CATEGORY_SWATCHES[CATEGORIES.length % CATEGORY_SWATCHES.length];
    el.catName.value = '';
    el.catFormTitle.textContent = '新增分类';
    el.catForm.hidden = false;
    renderCatSwatches();
    el.catName.focus();
  });
  if (el.catCancel) el.catCancel.addEventListener('click', function () {
    catEditIdx = -1; el.catForm.hidden = true;
  });
  if (el.catSave) el.catSave.addEventListener('click', commitCatDraft);
  if (el.catName) el.catName.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); commitCatDraft(); }
  });
  if (el.catMask) el.catMask.addEventListener('click', function (e) {
    if (e.target === el.catMask) closeCatManager();
  });

  /* ---------- 启动 ---------- */
  fillCategorySelects();
  applyViewMode();
  var bootSeq = 0;
  var bootRetries = 0;

  function boot() {
    var mySeq = ++bootSeq;
    var d = new Date();
    var week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    el.todayLabel.textContent = (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + week;

    return load().then(function (data) {
      if (mySeq !== bootSeq) return;
      // ★读取失败返回 null：不能覆盖已经加载好的列表。
      //   start() 会 boot 三次，最后一次失败时旧逻辑把界面刷空。
      if (!data.todos) {
        // 三次都是桥接慢/失败时不能让界面一直空着：有限次重试。
        // 磁盘真是空列表会返回 []（成功），不会走到这里。
        if (bootRetries < 3) {
          bootRetries++;
          setTimeout(function () { if (mySeq === bootSeq) boot(); }, 700);
        }
        return;
      }
      bootRetries = 0;
      var next = normalizeTodos(data.todos);
      // 读到空但屏幕上已有内容：多半是桥接返回了空串被误判，别清零。
      // 正常删空后启动内存本来就是 []，这条不会误伤。
      if (!next.length && todos.length) return;
      todos = next;
      syncParentHint();
      render();
      // 小卡片里输入框在抽屉中，别抢焦点（否则一启动就弹开抽屉）
      if (!document.body.classList.contains('mode-mini')) el.inputText.focus();
    });
  }

  /** 打开 exe 自动查一次更新（静默）：有新版本由 checkUpdate 决定弹窗还是亮红点。
   *  pywebviewready 和轮询两条启动路径都会走到，这里保证只查一次。
   *  2026-12-07：原来只在轮询分支里延迟 1.2 秒查一次，桥接慢一点就白发；
   *  现在两条路径都挂、延迟缩短到 600ms，读失败再重试两次。 */
  var autoUpdateChecked = false;
  var autoUpdateRetries = 0;
  function autoCheckUpdateOnce() {
    if (autoUpdateChecked || !bridge()) return;
    autoUpdateChecked = true;
    setTimeout(function () {
      checkUpdate(true).then(function (data) {
        if (!data && autoUpdateRetries < 2) {
          autoUpdateRetries++;
          setTimeout(function () { checkUpdate(true); }, 2000);
        }
      });
    }, 600);
  }

  function start() {
    // app.js 作为页面普通脚本执行时，pywebview 往往尚未注入 window.pywebview，
    // 所以先启动一次，桥接就绪后再启动一次以载入磁盘数据。
    syncDateField();
    initWindowUi();
    initVersion();
    boot();

    window.addEventListener('pywebviewready', function () {
      loadCategoriesFromApi();
      boot();
      syncWindowState();
      autoSyncPullOnce();
      autoCheckUpdateOnce();
      startSyncPolling();   // ★手机改了桌面能自动跟上，不用手动点下载
    });

    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var a = bridge();
      if (a && typeof a.load_todos === 'function') {
        clearInterval(timer);
        loadCategoriesFromApi();
        boot();
        autoSyncPullOnce();
        autoCheckUpdateOnce();
        startSyncPolling();   // ★同 pywebviewready 路径，幂等只起一个定时器
        // 桥接就绪后必须再同步一次窗口状态：
        // initWindowUi 那次基本都拿不到 api，不同步的话开关会一直显示
        // 前端写死的默认值，跟磁盘里的真实配置对不上。
        syncWindowState();
      } else if (tries > 40) {
        clearInterval(timer);
      }
    }, 250);
  }

  start();

  // 暴露给冒烟测试
  window.__todoApp = {
    get todos() { return todos; },
    set todos(v) { todos = v; },
    addTodo: addTodo,
    toggle: toggle,
    remove: remove,
    removeNow: removeNow,
    render: render,
    visibleTodos: visibleTodos,
    isOverdue: isOverdue,
    formatDue: formatDue,
    daysUntil: daysUntil,
    nextDueDate: nextDueDate,
    parseQuickInput: parseQuickInput,
    normalizeTodos: normalizeTodos,
    setComposeRepeat: setComposeRepeat,
    getComposeRepeat: function () { return composeRepeat; },
    moveTodo: moveTodo,
    togglePin: togglePin,
    scrollListTop: scrollListTop,
    save: save,
    flushAndClose: flushAndClose,
    boot: boot,
    start: start,
    applyMode: applyMode,
    applyOnTop: applyOnTop,
    applyWindowState: applyWindowState,
    syncNavActive: syncNavActive,
    getFilter: function () { return filter; },
    /* 更新检查 */
    compareVer: compareVer,
    parseVer: parseVer,
    getUpdateState: function () { return updateState; },
    openUpdateDialog: openUpdateDialog,
    setUpdateBadge: setUpdateBadge,
    renderUpdateLabel: renderUpdateLabel,
    checkUpdate: checkUpdate,
    getCurrentVersion: function () { return currentVersion; }
  };
})();
