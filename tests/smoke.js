/* 冒烟测试注入脚本：验证待办应用核心业务流 */
(function () {
  window.__errors = [];
  window.addEventListener('error', function (e) { window.__errors.push(e.message); });

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function run() {
    var R = [];
    // 2026-12-29：完成圆钮 + 勾号动画 + 分项模式
    t('勾选勾号与退场动画已接入', function () {
      var s = document.styleSheets[0] ? document.styleSheets[0].cssRules : null;
      var txt = Array.prototype.map.call(s || [], function (r) { return r.cssText || ''; }).join('');
      return txt.indexOf('check-draw') >= 0 && txt.indexOf('item-complete') >= 0
        ? true : '缺少 keyframes';
    });
    t('分项模式提示元素存在', function () {
      var h = document.getElementById('parentHint');
      return h && h.hidden ? true : '缺少 parentHint 或初始未隐藏';
    });
    t('设置开关圆钮有滑动过渡', function () {
      var thumb = document.querySelector('.switch i');
      if (!thumb) return '没有开关圆钮';
      var st = getComputedStyle(thumb);
      var dur = parseFloat(st.transitionDuration || '0');
      return dur > 0 ? true : 'transition-duration=' + st.transitionDuration;
    });
    // 2026-12-07 新增：更新日志入口 + 云同步按钮精简
    t('设置页有更新日志入口', function () {
      return !!document.getElementById('menuChangelog');
    });
    t('更新日志可打开并列出版本', function () {
      var m = document.getElementById('menuChangelog');
      if (!m) return false;
      m.click();
      var mask = document.getElementById('logMask');
      var body = document.getElementById('logBody');
      var ok = mask && !mask.hidden && body && body.querySelectorAll('.log-ver').length >= 3;
      var c = document.getElementById('logClose');
      if (c) c.click();
      return ok ? true : '弹窗没打开或没有版本条目';
    });
    t('更新日志条目统一【新增】【优化】【修复】', function () {
      var m = document.getElementById('menuChangelog');
      if (!m) return false;
      m.click();
      var body = document.getElementById('logBody');
      var latest = body ? body.querySelector('.log-ver') : null;
      var items = latest ? latest.querySelectorAll('li') : [];
      var ok = items.length > 0 && Array.prototype.every.call(items, function (li) {
        return /^【(新增|优化|修复)】/.test(li.textContent || '');
      });
      var c = document.getElementById('logClose');
      if (c) c.click();
      return ok ? true : '存在未加【】前缀的条目';
    });
    t('云同步按钮文字精简为两字', function () {
      var ids = ['syncSave', 'syncTest', 'syncDown', 'syncUp'];
      for (var i = 0; i < ids.length; i++) {
        var n = document.getElementById(ids[i]);
        if (!n || n.textContent.trim().length !== 2) return ids[i] + ' 文案不是两字';
      }
      return true;
    });
    function t(name, fn) {
      var r;
      try { r = fn(); }
      catch (e) { R.push('ERR  ' + name + ' :: ' + e.message); return; }
      if (r === true) { R.push('OK   ' + name); }
      else if (r === false) { R.push('FAIL ' + name); }
      else { R.push('FAIL ' + name + ' :: ' + r); }
    }

    var A = window.__todoApp;
    var list = function () { return document.querySelectorAll('.todo-item'); };
    var byTitle = function (title) {
      return A.todos.filter(function (x) { return x.title === title; })[0];
    };
    var itemEl = function (id) { return document.querySelector('.todo-item[data-id="' + id + '"]'); };

    t('应用对象已暴露', function () { return (A && A.todos !== undefined) ? true : 'window.__todoApp 未定义'; });
    t('日期标签已填充', function () {
      var v = document.getElementById('todayLabel').textContent;
      return /\d+月\d+日/.test(v) ? true : '值=' + v;
    });
    t('空状态初始可见', function () {
      return document.getElementById('emptyState').hidden === false ? true : '空状态未显示';
    });
    t('初始列表为空', function () { return list().length === 0 ? true : 'n=' + list().length; });

    /* ---- 添加 ---- */
    t('添加待办', function () {
      document.getElementById('inputText').value = '测试任务A';
      document.getElementById('addBtn').click();
      return A.todos.length === 1 ? true : 'len=' + A.todos.length;
    });
    t('添加后输入框清空', function () {
      return document.getElementById('inputText').value === '' ? true : '未清空';
    });
    t('列表渲染出 1 项', function () { return list().length === 1 ? true : 'n=' + list().length; });
    t('列表项显示标题', function () {
      var el = document.querySelector('.todo-title');
      return el && el.textContent === '测试任务A' ? true : 'text=' + (el && el.textContent);
    });
    t('小卡片添加后自动关闭抽屉', function () {
      // 抽屉展开时底部栏被淡掉，「+」也点不到，加完不收等于没地方关
      var snapshot = A.todos.slice();
      var savedMode = document.body.classList.contains('mode-full') ? 'full' : 'mini';
      A.applyMode('mini');              // headless Chrome 宽 800，默认是完整模式
      document.getElementById('btnQuickAdd').click();
      var opened = document.body.classList.contains('is-adding');
      document.getElementById('inputText').value = '加完就收测试';
      document.getElementById('addBtn').click();
      var closed = !document.body.classList.contains('is-adding');
      A.todos = snapshot;              // 恢复现场，别影响后面的计数断言
      A.applyMode(savedMode);
      A.render();
      return (opened && closed) ? true : '打开=' + opened + ' 关闭=' + closed;
    });
    t('空白输入被忽略', function () {
      document.getElementById('inputText').value = '   ';
      document.getElementById('addBtn').click();
      return A.todos.length === 1 ? true : 'len=' + A.todos.length;
    });
    t('回车键添加生效', function () {
      var inp = document.getElementById('inputText');
      inp.value = '回车添加';
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return A.todos.length === 2 ? true : 'len=' + A.todos.length;
    });

    /* ---- 优先级 ---- */
    t('优先级切换生效', function () {
      document.querySelector('#prioritySeg .seg-btn[data-priority="high"]').click();
      document.getElementById('inputText').value = '高优任务';
      document.getElementById('addBtn').click();
      var item = byTitle('高优任务');
      return item && item.priority === 'high' ? true : 'prio=' + (item && item.priority);
    });
    t('优先级标签渲染', function () {
      return document.querySelectorAll('.todo-item .tag-high').length === 1 ? true : 'tag-high数=' + document.querySelectorAll('.todo-item .tag-high').length;
    });
    t('中高低三档标签都存在', function () {
      document.querySelector('#prioritySeg .seg-btn[data-priority="medium"]').click();
      document.getElementById('inputText').value = '中优任务';
      document.getElementById('addBtn').click();
      document.querySelector('#prioritySeg .seg-btn[data-priority="low"]').click();
      document.getElementById('inputText').value = '低优任务';
      document.getElementById('addBtn').click();
      var c = document.querySelectorAll('.todo-item .tag-medium').length;
      var d = document.querySelectorAll('.todo-item .tag-low').length;
      return (c === 3 && d === 1) ? true : 'medium=' + c + ' low=' + d;
    });

    /* ---- 勾选完成 ---- */
    t('完成勾选按钮为方框小圆角（v1.8.3 样式）', function () {
      var c = document.querySelector('.check');
      if (!c) return '没有勾选按钮';
      var r = getComputedStyle(c).borderRadius;
      return r !== '50%' && /px$/.test(r) ? true : 'border-radius=' + r;
    });
    t('勾选完成切换', function () {
      var id = A.todos[0].id;
      itemEl(id).querySelector('.check').click();
      var done = A.todos.filter(function (x) { return x.done; }).length;
      return done === 1 ? true : 'done数=' + done;
    });
    t('已完成项加 is-done 类', function () {
      return document.querySelectorAll('.todo-item.is-done').length === 1 ? true : 'is-done 数=' + document.querySelectorAll('.todo-item.is-done').length;
    });
    t('再次点击恢复未完成', function () {
      document.querySelector('.todo-item.is-done .check').click();
      return A.todos.filter(function (x) { return x.done; }).length === 0 ? true : '仍有已完成';
    });

    /* ---- 截止日期与逾期 ---- */
    t('日期设置与逾期判定', function () {
      var past = new Date(); past.setDate(past.getDate() - 3);
      var ds = past.getFullYear() + '-' + pad(past.getMonth() + 1) + '-' + pad(past.getDate());
      document.getElementById('inputDate').value = ds;
      document.getElementById('inputText').value = '逾期任务';
      document.getElementById('addBtn').click();
      var item = byTitle('逾期任务');
      return A.isOverdue(item) === true ? true : 'isOverdue=false';
    });
    t('逾期项加 is-overdue 类', function () {
      return document.querySelectorAll('.todo-item.is-overdue').length === 1 ? true : '未标记';
    });
    t('逾期文案正确', function () {
      var el = document.querySelectorAll('.tag-overdue')[0];
      return el && /逾期/.test(el.textContent) ? true : 'text=' + (el && el.textContent);
    });
    t('逾期计数更新', function () {
      return document.getElementById('countOverdue').textContent === '1' ? true : 'count=' + document.getElementById('countOverdue').textContent;
    });
    t('今日到期不算逾期', function () {
      var d = new Date();
      var ds = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
      document.getElementById('inputDate').value = ds;
      document.getElementById('inputText').value = '当天任务';
      document.getElementById('addBtn').click();
      var item = byTitle('当天任务');
      return A.isOverdue(item) === false ? true : '误判为逾期';
    });
    t('今日到期标签文案', function () {
      var item = byTitle('当天任务');
      var el = itemEl(item.id).querySelector('.tag-date');
      return el && el.textContent === '今天' ? true : 'text=' + (el && el.textContent);
    });

    /* ---- 筛选 ---- */
    t('筛选-已逾期', function () {
      document.querySelector('.nav-item[data-filter="overdue"]').click();
      return A.visibleTodos().length === 1 ? true : 'n=' + A.visibleTodos().length;
    });
    t('筛选-已完成(空)', function () {
      document.querySelector('.nav-item[data-filter="done"]').click();
      return A.visibleTodos().length === 0 ? true : 'n=' + A.visibleTodos().length;
    });
    t('筛选-全部', function () {
      document.querySelector('.nav-item[data-filter="all"]').click();
      return A.visibleTodos().length === 7 ? true : 'n=' + A.visibleTodos().length;
    });
    t('筛选-今天', function () {
      document.querySelector('.nav-item[data-filter="today"]').click();
      return A.visibleTodos().length === 1 ? true : 'n=' + A.visibleTodos().length;
    });
    t('筛选状态切换到列表', function () {
      document.querySelector('.nav-item[data-filter="all"]').click();
      return list().length === 7 ? true : 'n=' + list().length;
    });
    t('从空筛选切回全部不重播进场动画', function () {
      // 上一步是「已完成」（空列表）→「全部」。以前靠「DOM 里没这个 id」判断新项，
      // 这一下会让 7 条全部重播下落进场，看着像整页刷新。
      var n = document.querySelectorAll('.todo-item.is-enter').length;
      return n === 0 ? true : '带进场的项=' + n;
    });

    /* ---- 排序 ---- */
    t('排序-高优先级在前', function () {
      var vis = A.visibleTodos();
      return vis[0].priority === 'high' ? true : '首项=' + vis[0].priority;
    });

    /* ---- 删除 ---- */
    t('删除待办', function () {
      var item = byTitle('测试任务A');
      itemEl(item.id).querySelector('.del-btn').click();
      // 删除现在先播 0.2s 退场，数据在动画结束才真正移除：
      // 这里验「按钮→进入退场」，再用 removeNow 立即结算，避免影响后面的计数
      var leaving = document.querySelectorAll('.todo-item.is-leaving').length;
      var lenDuringAnim = A.todos.length;
      A.removeNow(item.id);
      return (leaving === 1 && lenDuringAnim === 7 && A.todos.length === 6)
        ? true : 'leaving=' + leaving + ' 动画中=' + lenDuringAnim + ' 结算后=' + A.todos.length;
    });
    t('删除后列表同步', function () {
      return list().length === 6 ? true : 'n=' + list().length;
    });

    /* ---- 编辑 ---- */
    t('打开编辑弹窗', function () {
      var item = A.todos[0];
      itemEl(item.id).querySelector('.edit-btn').click();
      return document.getElementById('modalMask').hidden === false ? true : '弹窗未打开';
    });
    t('弹窗回填标题', function () {
      var item = A.todos[0];
      return document.getElementById('editText').value === item.title ? true : '值=' + document.getElementById('editText').value;
    });
    t('弹窗回填优先级', function () {
      var item = A.todos[0];
      var active = document.querySelector('#editPrioritySeg .seg-btn.is-active');
      return active && active.getAttribute('data-priority') === item.priority ? true : 'prio不匹配';
    });
    t('保存编辑生效', function () {
      document.getElementById('editText').value = '改名后的任务';
      document.getElementById('editSave').click();
      var ok = A.todos.some(function (x) { return x.title === '改名后的任务'; });
      var mask = document.getElementById('modalMask');
      // 关闭走退场动画，hidden 会晚 150ms 才立起来，这里验「已进入退场」
      var closing = mask.classList.contains('is-closing') || mask.hidden === true;
      return (ok && closing) ? true : '内容=' + ok + ' 退场=' + closing;
    });
    t('弹窗内删除生效', function () {
      var item = A.todos[0];
      itemEl(item.id).querySelector('.edit-btn').click();
      document.getElementById('editDelete').click();
      var leaving = document.querySelectorAll('.todo-item.is-leaving').length;
      A.removeNow(item.id);
      return (leaving === 1 && A.todos.length === 5) ? true : 'leaving=' + leaving + ' len=' + A.todos.length;
    });
    t('ESC 关闭弹窗', function () {
      var item = A.todos[0];
      itemEl(item.id).querySelector('.edit-btn').click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      var mask = document.getElementById('modalMask');
      return (mask.hidden === true || mask.classList.contains('is-closing')) ? true : '弹窗未关闭';
    });
    t('在弹窗里拖选、松手落到遮罩上不会误关', function () {
      var item = A.todos[0];
      itemEl(item.id).querySelector('.edit-btn').click();
      var mask = document.getElementById('modalMask');
      var dialog = mask.querySelector('.modal');
      // 按下在弹窗里（开始拖选），松手落到遮罩上 —— 真实浏览器里 click 的目标是遮罩
      dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      var stillOpen = !mask.hidden && !mask.classList.contains('is-closing');
      // 真正的「点遮罩」：按下和松开都在遮罩上
      mask.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      mask.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      var closed = mask.hidden === true || mask.classList.contains('is-closing');
      return (stillOpen && closed) ? true : '拖选后=' + stillOpen + ' 点遮罩后=' + closed;
    });

    /* ---- 外部数据清洗 ---- */
    t('脏数据不影响列表（null / 字符串 / 缺字段）', function () {
      var list = A.normalizeTodos([null, 'abc', 42, { title: '没有 id' }, { id: 'k', title: '正常', done: false }]);
      var okId = list.length === 2 && list[0].id && typeof list[0].id === 'string' &&
                 list[1].id === 'k' && list[0].title === '没有 id';
      return okId ? true : JSON.stringify(list);
    });
    t('重复 id 会被换成新 id', function () {
      var list = A.normalizeTodos([{ id: 'dup', title: '一' }, { id: 'dup', title: '二' }]);
      return (list.length === 2 && list[0].id !== list[1].id) ? true : JSON.stringify(list);
    });
    t('非法日期/重复周期被归一', function () {
      var list = A.normalizeTodos([{ id: 'x', title: 't', due: '2026/13/40', repeat: 'hourly', time: '9:5' }]);
      return (list[0].due === '' && list[0].repeat === 'none' && list[0].time === '') ? true : JSON.stringify(list[0]);
    });

    /* ---- 进度与统计 ---- */
    t('进度百分比计算', function () {
      var all = A.todos.length;
      var done = A.todos.filter(function (x) { return x.done; }).length;
      var pct = all ? Math.round(done / all * 100) : 0;
      return document.getElementById('progressPct').textContent === pct + '%' ? true : 'pct=' + document.getElementById('progressPct').textContent;
    });
    t('进度条宽度同步', function () {
      // 进度条改成 scaleX（合成层动画），不再改 width
      var tf = document.getElementById('progressFill').style.transform || '';
      var m = /scaleX\(([\d.]+)\)/.exec(tf);
      var pct = parseInt(document.getElementById('progressPct').textContent, 10);
      var scale = m ? Math.round(Number(m[1]) * 100) : -1;
      return scale === pct ? true : 'transform=' + tf + ' pct=' + pct;
    });
    t('各分类计数正确', function () {
      var all = A.todos.length;
      var done = A.todos.filter(function (x) { return x.done; }).length;
      var pend = all - done;
      var od = A.todos.filter(A.isOverdue).length;
      return (document.getElementById('countAll').textContent === String(all) &&
              document.getElementById('countPending').textContent === String(pend) &&
              document.getElementById('countDone').textContent === String(done) &&
              document.getElementById('countOverdue').textContent === String(od))
        ? true : '计数不符';
    });

    /* ---- 清除已完成 ---- */
    t('清除已完成', function () {
      document.getElementById('inputText').value = '待完成任务';
      document.getElementById('addBtn').click();
      document.querySelector('.todo-item .check').click();
      var before = A.todos.filter(function (x) { return x.done; }).length;
      document.getElementById('clearDoneBtn').click();
      var after = A.todos.filter(function (x) { return x.done; }).length;
      return (before > 0 && after === 0) ? true : 'before=' + before + ' after=' + after;
    });

    /* ---- 持久化 ---- */
    t('持久化已写入 localStorage', function () {
      try {
        var raw = localStorage.getItem('todos');
        if (!raw) return 'localStorage 为空';
        var parsed = JSON.parse(raw);
        return parsed.length === A.todos.length ? true : '持久化数=' + parsed.length + ' 内存数=' + A.todos.length;
      } catch (e) { return '读取失败: ' + e.message; }
    });
    t('持久化内容可回载', function () {
      var raw = JSON.parse(localStorage.getItem('todos'));
      var again = JSON.stringify(raw);
      return (JSON.parse(again).length === raw.length) ? true : '往返不一致';
    });

    /* ---- 空状态 ---- */
    t('空列表显示空状态', function () {
      document.querySelector('.nav-item[data-filter="done"]').click();
      return document.getElementById('emptyState').hidden === false ? true : '空状态未显示';
    });

    /* ---- 样式生效 ---- */
    t('扁平规范：不再使用 backdrop-filter', function () {
      var bad = [];
      ['.glass-refract', '.glass-panel', '.settings', '.hero'].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (!el) return;
        var cs = getComputedStyle(el);
        var bf = cs.backdropFilter || cs.webkitBackdropFilter;
        if (bf && bf !== 'none') bad.push(sel + '=' + bf);
      });
      return bad.length === 0 ? true : bad.join(' ');
    });
    t('扁平规范：面板是纯白不透明底', function () {
      var el = document.querySelector('.glass-panel');
      var bg = getComputedStyle(el).backgroundColor;
      return bg === 'rgb(255, 255, 255)' ? true : 'bg=' + bg;
    });
    t('扁平规范：用 1px 发丝线分区', function () {
      var el = document.querySelector('.minibar');
      var cs = getComputedStyle(el);
      var w = parseFloat(cs.borderBottomWidth);
      return (w === 1 && cs.borderBottomStyle === 'solid') ? true
        : 'border=' + cs.borderBottomWidth + ' ' + cs.borderBottomStyle;
    });
    t('扁平规范：背景是纯色画布', function () {
      var el = document.querySelector('.bg-stage');
      var bg = getComputedStyle(el).backgroundColor;
      return bg === 'rgb(244, 246, 250)' ? true : 'bg=' + bg;
    });
    t('SVG 折射滤镜已定义', function () {
      var f = document.getElementById('lgRefract');
      return (f && f.querySelector('feDisplacementMap')) ? true : '滤镜缺失';
    });
    t('色散三通道已配置', function () {
      var f = document.getElementById('lgRefract');
      // 只统计 type=matrix 的通道分离节点（saturate 那个不算）
      var mats = [].slice.call(f.querySelectorAll('feColorMatrix')).filter(function (n) {
        return (n.getAttribute('type') || 'matrix') === 'matrix';
      });
      return mats.length === 3 ? true : '色散矩阵数=' + mats.length;
    });
    t('折射滤镜含位移与模糊', function () {
      var f = document.getElementById('lgRefract');
      var disp = f.querySelector('feDisplacementMap');
      var blurs = f.querySelectorAll('feGaussianBlur');
      return (disp && blurs.length >= 1) ? true : 'disp=' + !!disp + ' blur数=' + blurs.length;
    });
    t('背景光斑层存在', function () {
      return document.querySelectorAll('.bg-orb').length === 4 ? true : 'orb数=' + document.querySelectorAll('.bg-orb').length;
    });

    /* ---- 可交互性：确认没有被遮挡 ---- */
    t('输入框可获得焦点', function () {
      var inp = document.getElementById('inputText');
      inp.focus();
      return document.activeElement === inp ? true : '焦点落在 ' + (document.activeElement && document.activeElement.tagName);
    });
    t('输入框未被遮挡', function () {
      var inp = document.getElementById('inputText');
      var r = inp.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return (hit === inp || inp.contains(hit)) ? true
        : '命中元素为 ' + (hit && (hit.tagName + '.' + hit.className));
    });
    t('添加按钮未被遮挡', function () {
      var b = document.getElementById('addBtn');
      var r = b.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return (hit === b || b.contains(hit)) ? true
        : '命中元素为 ' + (hit && (hit.tagName + '.' + hit.className));
    });
    t('勾选框未被遮挡', function () {
      // 保证列表中有项目可测
      document.querySelector('.nav-item[data-filter="all"]').click();
      if (!document.querySelector('.todo-item .check')) {
        document.getElementById('inputText').value = '遮挡检测用项';
        document.getElementById('addBtn').click();
      }
      var c = document.querySelector('.todo-item .check');
      if (!c) return '仍无列表项';
      var r = c.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return (hit === c || c.contains(hit)) ? true
        : '命中元素为 ' + (hit && (hit.tagName + '.' + hit.className));
    });

    /* ---- 迷你/完整模式切换 ---- */
    // 测试视口较宽，先显式切到迷你模式再断言
    t('可切换到迷你模式', function () {
      A.applyMode('mini');
      return document.body.classList.contains('mode-mini') ? true : 'class=' + document.body.className;
    });
    t('迷你模式显示筛选胶囊', function () {
      var d = getComputedStyle(document.getElementById('filterChips')).display;
      return d === 'flex' ? true : 'display=' + d;
    });
    t('迷你模式隐藏侧边栏', function () {
      var d = getComputedStyle(document.querySelector('.sidebar')).display;
      return d === 'none' ? true : 'display=' + d;
    });
    t('迷你模式显示底部进度', function () {
      var d = getComputedStyle(document.querySelector('.mini-foot')).display;
      return d === 'flex' ? true : 'display=' + d;
    });
    t('迷你计数与内存一致', function () {
      var pending = A.todos.filter(function (x) { return !x.done; }).length;
      var shown = document.getElementById('miniCount').textContent;
      return shown === String(pending) ? true : 'DOM=' + shown + ' 期望=' + pending;
    });
    t('迷你进度条与百分比一致', function () {
      var tf = document.getElementById('miniFill').style.transform || '';
      var m = /scaleX\(([\d.]+)\)/.exec(tf);
      var pct = parseInt(document.getElementById('progressPct').textContent, 10);
      var scale = m ? Math.round(Number(m[1]) * 100) : -1;
      return scale === pct ? true : 'transform=' + tf + ' pct=' + pct;
    });
    t('小框无横向溢出', function () {
      // 关键：380 宽小框里筛选胶囊与按钮不能被挤出去
      var chips = document.getElementById('filterChips');
      var last = chips.lastElementChild.getBoundingClientRect();
      var box = chips.getBoundingClientRect();
      return last.right <= box.right + 1 ? true
        : '末项右缘 ' + Math.round(last.right) + ' 超出容器右缘 ' + Math.round(box.right);
    });
    t('窗口按钮排布在框内', function () {
      var acts = document.querySelector('.minibar-actions');
      var closeBtn = document.getElementById('btnClose');
      var r = closeBtn.getBoundingClientRect();
      var a = acts.getBoundingClientRect();
      return (r.right <= a.right + 1 && r.width > 0) ? true
        : 'close right=' + Math.round(r.right) + ' actions right=' + Math.round(a.right) + ' w=' + Math.round(r.width);
    });
    t('图钉按钮反映置顶状态', function () {
      A.applyOnTop(true);
      var on = document.getElementById('btnPin').classList.contains('is-on');
      A.applyOnTop(false);
      var off = document.getElementById('btnPin').classList.contains('is-on');
      A.applyOnTop(true);
      return (on === true && off === false) ? true : 'on=' + on + ' off=' + off;
    });
    t('可切回完整模式', function () {
      A.applyMode('full');
      var cls = document.body.classList.contains('mode-full');
      var side = getComputedStyle(document.querySelector('.sidebar')).display;
      var chips = getComputedStyle(document.getElementById('filterChips')).display;
      return (cls && side !== 'none' && chips === 'none') ? true
        : 'class=' + document.body.className + ' sidebar=' + side + ' chips=' + chips;
    });
    t('筛选胶囊与侧边栏状态同步', function () {
      A.applyMode('mini');
      document.querySelector('#filterChips .chip[data-filter="today"]').click();
      var navAct = document.querySelector('.nav-item.is-active').getAttribute('data-filter');
      var chipAct = document.querySelector('#filterChips .chip.is-active').getAttribute('data-filter');
      document.querySelector('.nav-item[data-filter="all"]').click();
      var chipAct2 = document.querySelector('#filterChips .chip.is-active').getAttribute('data-filter');
      return (navAct === 'today' && chipAct === 'today' && chipAct2 === 'all') ? true
        : 'nav=' + navAct + ' chip=' + chipAct + ' chip2=' + chipAct2;
    });

    /* ==========================================================
       新增功能：重复任务 / 分组 / 备注 / 快速语法 / 拖拽
       ========================================================== */

    /* ---- 重复任务周期推进 ---- */
    // 说明：nextDueDate 会把过期日期一路追到「今天之后」，
    // 所以验证「推进一个周期」必须用未来日期做基准。
    function shiftDate(days) {
      var d = new Date();
      d.setDate(d.getDate() + days);
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    function addDaysTo(dateStr, n) {
      var d = new Date(dateStr + 'T00:00:00');
      d.setDate(d.getDate() + n);
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }

    t('重复-每天推进一天', function () {
      var base = shiftDate(30);
      var n = A.nextDueDate(base, 'daily');
      return n === addDaysTo(base, 1) ? true : n + ' 期望 ' + addDaysTo(base, 1);
    });
    t('重复-每周推进七天', function () {
      var base = shiftDate(30);
      var n = A.nextDueDate(base, 'weekly');
      return n === addDaysTo(base, 7) ? true : n + ' 期望 ' + addDaysTo(base, 7);
    });
    t('重复-每月跨月正确', function () {
      // 找下一个 1 月 31 日，验证压到 2 月末
      var y = new Date().getFullYear() + 1;
      var n = A.nextDueDate(y + '-01-31', 'monthly');
      var expect = y + '-02-' + (new Date(y, 2, 0).getDate() < 10 ? '0' : '') + new Date(y, 2, 0).getDate();
      return n === expect ? true : n + ' 期望 ' + expect;
    });
    t('重复-每年闰日处理', function () {
      // 2028 是闰年，2/29 的下一次应为 2029-02-28
      var n = A.nextDueDate('2028-02-29', 'yearly');
      return n === '2029-02-28' ? true : n;
    });
    t('重复-工作日跳过周末', function () {
      // 从未来某天起推进，结果必须是周一到周五
      var n = A.nextDueDate(shiftDate(30), 'weekday');
      var wd = new Date(n + 'T00:00:00').getDay();
      return (wd >= 1 && wd <= 5) ? true : n + ' 是周' + wd;
    });
    t('重复-逾期后推到未来', function () {
      var n = A.nextDueDate('2020-01-01', 'daily');
      return A.daysUntil(n) >= 0 ? true : '推到 ' + n + ' 仍是过去';
    });
    t('重复-很久以前的工作日也能追上', function () {
      var n = A.nextDueDate('2019-05-01', 'weekday');
      return A.daysUntil(n) >= 0 ? true : '推到 ' + n + ' 仍是过去';
    });

    /* ---- 重复任务完成行为 ---- */
    t('重复任务完成不置为已完成', function () {
      A.todos = [{
        id: 'rep1', title: '每日站会', priority: 'medium',
        due: A.daysUntil('2026-10-27') === null ? '' : '2026-10-27',
        time: '09:00', repeat: 'daily', group: '', note: '',
        done: false, createdAt: 1
      }];
      A.render();
      A.toggle('rep1');
      var t = A.todos[0];
      return (t.done === false) ? true : 'done 被置为 true';
    });
    t('重复任务完成会推进日期', function () {
      var t = A.todos[0];
      return (t.due && A.daysUntil(t.due) >= 0) ? true : 'due=' + t.due;
    });
    t('重复任务记录完成次数', function () {
      var t = A.todos[0];
      return t.doneCount === 1 ? true : 'doneCount=' + t.doneCount;
    });
    t('非重复任务完成后置为已完成', function () {
      A.todos = [{ id: 'once1', title: '一次性任务', priority: 'medium', due: '', done: false, createdAt: 1 }];
      A.render();
      A.toggle('once1');
      return A.todos[0].done === true ? true : 'done 未变化';
    });

    /* ---- 设置页：窗口级开关状态同步 ---- */
    t('applyWindowState 同步窗口级开关', function () {
      A.applyWindowState({
        mode: 'mini', on_top: true, snap: false, app_name: 'x',
        mini_preset: 1, collapsed: false, collapse_edge: '',
        collapse_min: false, auto_collapse: false,
        close_action: 'tray', autostart: true
      });
      var auto = document.getElementById('setAutoCollapse').classList.contains('is-on');
      var col = document.getElementById('setCollapse').classList.contains('is-on');
      var top = document.getElementById('setTop').classList.contains('is-on');
      var tray = document.querySelector('#setCloseAction button[data-close="tray"]')
        .classList.contains('is-active');
      var ast = document.getElementById('setAutoStart').classList.contains('is-on');
      if (auto) return 'auto_collapse 未同步';
      if (col) return 'collapse_min 未同步';
      if (!top) return 'on_top 未同步';
      if (!tray) return 'close_action 未同步';
      if (!ast) return 'autostart 未同步';
      return true;
    });
    t('窗口级开关恢复默认态', function () {
      A.applyWindowState({
        mode: 'mini', on_top: true, snap: true, app_name: 'x',
        mini_preset: 1, collapsed: false, collapse_edge: '',
        collapse_min: true, auto_collapse: true,
        close_action: 'quit', autostart: false
      });
      var auto = document.getElementById('setAutoCollapse').classList.contains('is-on');
      var col = document.getElementById('setCollapse').classList.contains('is-on');
      var quit = document.querySelector('#setCloseAction button[data-close="quit"]')
        .classList.contains('is-active');
      return (auto && col && quit) ? true : '恢复失败';
    });
    t('设置行整行可点', function () {
      var row = document.getElementById('setAutoCollapse').closest('.set-row');
      return row.classList.contains('is-clickable') ? true : '行未标记为可点';
    });

    /* ---- 添加区：重复周期 + 小卡片抽屉 ---- */
    t('添加区有重复下拉', function () {
      var s = document.getElementById('inputRepeat');
      return s && s.options.length === 6 ? true : '缺失或选项数=' + (s && s.options.length);
    });
    t('重复下拉默认不重复', function () {
      return A.getComposeRepeat() === 'none' ? true : '值=' + A.getComposeRepeat();
    });
    t('选择重复后添加生成周期任务', function () {
      A.todos = [];
      A.render();
      var s = document.getElementById('inputRepeat');
      s.value = 'weekly';
      s.dispatchEvent(new Event('change'));
      // 标题别带「每周」——会被快速语法吃掉，这里只想验证下拉本身
      document.getElementById('inputText').value = '复盘会';
      document.getElementById('addBtn').click();
      var it = byTitle('复盘会');
      return it && it.repeat === 'weekly' ? true : 'repeat=' + (it && it.repeat);
    });
    t('周期任务渲染重复标签', function () {
      var it = byTitle('复盘会');
      var el = it && itemEl(it.id);
      var tag = el && el.querySelector('.tag-repeat');
      return tag && /每周/.test(tag.textContent) ? true : 'tag=' + (tag && tag.textContent);
    });
    t('添加后重复下拉复位', function () {
      return A.getComposeRepeat() === 'none' ? true : '值=' + A.getComposeRepeat();
    });
    t('文字里的重复语法会同步下拉', function () {
      var i = document.getElementById('inputText');
      i.value = '每天喝水 每天';
      i.dispatchEvent(new Event('input'));
      return A.getComposeRepeat() === 'daily' ? true : '值=' + A.getComposeRepeat();
    });
    t('迷你模式添加区默认收起', function () {
      A.applyMode('mini');
      var c = document.querySelector('.composer');
      return getComputedStyle(c).display === 'none' ? true : 'display=' + getComputedStyle(c).display;
    });
    t('小卡片底部有加号', function () {
      var b = document.getElementById('btnQuickAdd');
      return b && getComputedStyle(b).display !== 'none' ? true : '加号不可见';
    });
    t('点加号展开添加区', function () {
      document.getElementById('btnQuickAdd').click();
      var c = document.querySelector('.composer');
      var shown = getComputedStyle(c).display !== 'none';
      return document.body.classList.contains('is-adding') && shown
        ? true : 'class=' + document.body.className + ' display=' + getComputedStyle(c).display;
    });
    t('点加号再点一次收起', function () {
      document.getElementById('btnQuickAdd').click();
      return !document.body.classList.contains('is-adding') ? true : '仍展开';
    });
    t('切回完整模式添加区常驻', function () {
      A.applyMode('full');
      var c = document.querySelector('.composer');
      var ok = !document.body.classList.contains('is-adding') && getComputedStyle(c).display !== 'none';
      // 后面还有测试依赖「小卡片」形态（缩放手柄只在 mini 下显示），切回去
      A.applyMode('mini');
      return ok ? true : 'display=' + getComputedStyle(c).display;
    });

    /* ---- 分组已移除 ---- */
    t('分组接口已不在应用对象上', function () {
      var bad = [];
      ['groups', 'groupFilter', 'setGroupFilter', 'createGroup'].forEach(function (k) {
        if (k in A) bad.push(k);
      });
      return bad.length === 0 ? true : '仍存在：' + bad.join(',');
    });
    t('界面里没有分组区块', function () {
      var n = document.querySelectorAll('#groupList, #groupMenu, #editGroupChips, .group-section').length;
      return n === 0 ? true : '残留 ' + n + ' 个节点';
    });
    t('旧数据里的 group 字段不再渲染标签', function () {
      A.todos = [{
        id: 'g1', title: '写周报', priority: 'medium', due: '',
        group: '工作', done: false, createdAt: 2
      }];
      A.render();
      return document.querySelector('.tag-group') === null ? true : '仍渲染了分组标签';
    });

    /* ---- 备注 ---- */
    t('备注显示在任务下方', function () {
      A.todos = [{
        id: 'n1', title: '有备注的任务', priority: 'medium', due: '',
        note: '这是补充说明', done: false, createdAt: 1
      }];
      A.render();
      var note = document.querySelector('.todo-item .todo-note');
      return note && note.textContent === '这是补充说明' ? true : '没有备注元素';
    });
    t('无备注不渲染备注元素', function () {
      A.todos = [{ id: 'n2', title: '无备注', priority: 'medium', due: '', note: '', done: false, createdAt: 1 }];
      A.render();
      return document.querySelector('.todo-item .todo-note') === null ? true : '多余备注元素';
    });

    /* ---- 快速添加语法 ---- */
    t('语法-解析优先级', function () {
      var r = A.parseQuickInput('写方案 !高');
      return (r.priority === 'high' && r.title === '写方案') ? true : JSON.stringify(r);
    });
    t('语法-解析分类标签', function () {
      var r = A.parseQuickInput('整理资料 #工作');
      return (r.group === undefined && r.category === '工作' && r.title === '整理资料')
        ? true : JSON.stringify(r);
    });
    t('语法-未知标签保留在标题', function () {
      var r = A.parseQuickInput('整理资料 #不存在分类');
      return (r.category === '' && r.title.indexOf('#不存在分类') >= 0)
        ? true : JSON.stringify(r);
    });
    t('语法-解析明天', function () {
      var r = A.parseQuickInput('交报告 明天');
      var d = new Date(); d.setDate(d.getDate() + 1);
      var expect = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      return (r.due === expect && r.title === '交报告') ? true : 'due=' + r.due + ' expect=' + expect;
    });
    t('语法-解析几点几分', function () {
      var r = A.parseQuickInput('开会 9点30分');
      return (r.time === '09:30') ? true : 'time=' + r.time;
    });
    t('语法-解析冒号时间', function () {
      var r = A.parseQuickInput('晨会 8:15');
      return (r.time === '08:15') ? true : 'time=' + r.time;
    });
    t('语法-解析每周', function () {
      var r = A.parseQuickInput('周会 每周');
      return (r.repeat === 'weekly' && r.title === '周会') ? true : JSON.stringify(r);
    });
    t('语法-组合解析', function () {
      var r = A.parseQuickInput('明天9点 客户拜访 !高 每天');
      var ok = r.priority === 'high' &&
               r.repeat === 'daily' && r.time === '09:00' && !!r.due;
      return ok ? true : JSON.stringify(r);
    });
    t('语法-普通文本不被误伤', function () {
      var r = A.parseQuickInput('买 3 个苹果');
      return (r.title === '买 3 个苹果' && !r.due && !r.priority) ? true : JSON.stringify(r);
    });
    t('语法-解析下周几', function () {
      var r = A.parseQuickInput('开会 下周三');
      return (r.due && A.daysUntil(r.due) > 0) ? true : 'due=' + r.due;
    });
    t('语法-下周X 落在 1~7 天内且是那一天', function () {
      // 旧实现是「最近的周X + 7」：本周那天已过时会多跳一周（周二说下周一 = 13 天后）
      var r = A.parseQuickInput('交周报 下周一');
      var d = A.daysUntil(r.due);
      var wd = new Date(r.due + 'T00:00:00').getDay();
      return (d >= 1 && d <= 7 && wd === 1) ? true : 'due=' + r.due + ' 天数=' + d + ' 星期=' + wd;
    });
    t('语法-非法分钟不当作时间', function () {
      var r = A.parseQuickInput('开会 9:99');
      return (!r.time && r.title.indexOf('9:99') >= 0) ? true : JSON.stringify(r);
    });

    /* ---- 用语法添加真任务 ---- */
    t('语法添加后字段生效', function () {
      A.todos = [];
      var inp = document.getElementById('inputText');
      inp.value = '语法任务 明天 !高';
      document.getElementById('addBtn').click();
      var t = A.todos[0];
      return (t && t.priority === 'high' && t.due && t.title === '语法任务')
        ? true : JSON.stringify(t);
    });

    /* ---- 拖拽排序 ---- */
    t('拖拽调整顺序并写入 order', function () {
      A.todos = [
        { id: 'd1', title: 'A', priority: 'medium', due: '', done: false, createdAt: 3 },
        { id: 'd2', title: 'B', priority: 'medium', due: '', done: false, createdAt: 2 },
        { id: 'd3', title: 'C', priority: 'medium', due: '', done: false, createdAt: 1 }
      ];
      A.render();
      // 用真实的 drag 事件走一遍事件委托链路，不再直接调 moveTodo：
      // 监听器改成挂在容器上后，必须确认 dragstart/drop 仍然通
      var items = document.querySelectorAll('.todo-item');
      var src = items[2], target = items[0];       // 把 C 拖到 A 前面
      var dt = new DataTransfer();
      try {
        src.dispatchEvent(new DragEvent('dragstart', {bubbles:true, dataTransfer:dt}));
        var r = target.getBoundingClientRect();
        var opt = {bubbles:true, cancelable:true, dataTransfer:dt, clientY:r.top + 2};
        target.dispatchEvent(new DragEvent('dragover', opt));
        target.dispatchEvent(new DragEvent('drop', opt));
        src.dispatchEvent(new DragEvent('dragend', {bubbles:true, dataTransfer:dt}));
      } catch (e) { return '拖放事件失败: ' + e.message; }
      var order = A.visibleTodos().map(function (x) { return x.title; }).join('');
      return order === 'CAB' ? true : '实际顺序=' + order;
    });

    /* ---- 提醒时间 ---- */
    t('带时间的任务显示时间', function () {
      A.todos = [{
        id: 'tm1', title: '晨会', priority: 'medium', due: '',
        time: '09:15', done: false, createdAt: 1
      }];
      A.render();
      var tags = A.visibleTodos()[0];
      var el2 = document.querySelector('.todo-item .tag-date');
      return el2 && /09:15/.test(el2.textContent) ? true : 'text=' + (el2 && el2.textContent);
    });

    /* ---- 备份（浏览器降级路径不报错） ---- */
    t('备份导出不抛异常', function () {
      // headless 环境下真实触发下载会挂起，这里把下载动作打桩掉
      var origCreate = URL.createObjectURL;
      var origRevoke = URL.revokeObjectURL;
      var origClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = function () { return 'blob:stub'; };
      URL.revokeObjectURL = function () { };
      HTMLAnchorElement.prototype.click = function () { };
      try {
        document.getElementById('menuBackup').click();
        return true;
      } catch (e) {
        return '抛出 ' + e.message;
      } finally {
        URL.createObjectURL = origCreate;
        URL.revokeObjectURL = origRevoke;
        HTMLAnchorElement.prototype.click = origClick;
      }
    });
    t('顶栏不再有设置按钮', function () {
      return document.getElementById('btnMenu') === null ? true : 'btnMenu 仍在';
    });
    t('侧边栏底部有设置入口', function () {
      var b = document.getElementById('btnSettings');
      if (!b) return '缺少 btnSettings';
      var foot = b.closest('.sidebar-foot');
      return foot ? true : '不在 sidebar-foot 里';
    });
    t('小卡片底部也有设置入口', function () {
      var b = document.getElementById('btnSettingsMini');
      if (!b) return '缺少 btnSettingsMini';
      return b.closest('.mini-foot') ? true : '不在 mini-foot 里';
    });
    t('从侧边栏打开设置页', function () {
      var m = document.getElementById('settingsPanel');
      document.getElementById('btnSettings').click();
      var opened = m.hidden === false;
      return opened ? true : '设置页没打开';
    });
    t('设置页含全部条目', function () {
      var need = ['setName', 'setSnap', 'setTop', 'setSize', 'appVersion',
                  'menuUpdate', 'menuBackup', 'menuRestore', 'menuClearDone',
                  'setCollapse', 'setAutoStart', 'menuQuit'];
      var miss = need.filter(function (id) { return !document.getElementById(id); });
      return miss.length === 0 ? true : '缺少 ' + miss.join(',');
    });
    t('设置页有贴边自动收起与关闭行为', function () {
      var need = ['setAutoCollapse', 'setCloseAction'];
      var miss = need.filter(function (id) { return !document.getElementById(id); });
      return miss.length === 0 ? true : '缺少 ' + miss.join(',');
    });
    t('设置页可从卡片入口打开', function () {
      document.getElementById('setBack').click();
      document.getElementById('btnSettingsMini').click();
      var opened = document.getElementById('settingsPanel').hidden === false;
      document.getElementById('setBack').click();
      return opened ? true : '没打开';
    });
    t('设置页把旧下拉菜单去掉了', function () {
      return document.getElementById('appMenu') === null ? true : 'appMenu 仍在';
    });
    t('设置页可返回', function () {
      document.getElementById('setBack').click();
      var p = document.getElementById('settingsPanel');
      return (p.hidden === true || p.classList.contains('is-closing')) ? true : '未关闭';
    });

    /* ---- 版本号比较（更新检查的核心判断） ---- */
    t('版本-相同版本判定无更新', function () {
      return A.compareVer('1.1.0', '1.1.0') === 0 ? true : '结果=' + A.compareVer('1.1.0', '1.1.0');
    });
    t('版本-补丁位更高', function () {
      return A.compareVer('1.1.1', '1.1.0') === 1 ? true : '结果=' + A.compareVer('1.1.1', '1.1.0');
    });
    t('版本-次版本更高', function () {
      return A.compareVer('1.2.0', '1.1.9') === 1 ? true : '结果=' + A.compareVer('1.2.0', '1.1.9');
    });
    t('版本-主版本更高', function () {
      return A.compareVer('2.0.0', '1.99.99') === 1 ? true : '结果=' + A.compareVer('2.0.0', '1.99.99');
    });
    t('版本-当前更新时应为负', function () {
      return A.compareVer('1.0.9', '1.1.0') === -1 ? true : '结果=' + A.compareVer('1.0.9', '1.1.0');
    });
    t('版本-位数不同也能比较', function () {
      return A.compareVer('1.2', '1.2.0') === 0 ? true : '结果=' + A.compareVer('1.2', '1.2.0');
    });
    t('版本-允许 v 前缀', function () {
      return A.compareVer('v1.2.0', '1.1.0') === 1 ? true : '结果=' + A.compareVer('v1.2.0', '1.1.0');
    });
    t('版本-非法字符不崩溃', function () {
      var r = A.compareVer('abc', '1.0.0');
      return (r === -1 || r === 0 || r === 1) ? true : '返回 ' + r;
    });

    t('更新角标可开关', function () {
      var dot = document.getElementById('btnSettings');
      A.setUpdateBadge(true);
      var on = dot.classList.contains('has-update');
      A.setUpdateBadge(false);
      var off = dot.classList.contains('has-update');
      return (on === true && off === false) ? true : 'on=' + on + ' off=' + off;
    });
    t('有新版本时按钮文案变化', function () {
      A.setUpdateBadge(true);
      var txt = document.getElementById('updateLabel').textContent;
      A.setUpdateBadge(false);
      return /发现新版本/.test(txt) ? true : 'text=' + txt;
    });

    /* ---- 检查更新：点下去必须立刻有反馈 ---- */
    t('点检查更新立刻显示检查中', function () {
      var st = A.getUpdateState();
      st.checking = false; st.task = null; st.askResult = false;
      var origFetch = window.fetch;
      window.fetch = function () { return new Promise(function () {}); };  // 永不返回
      A.checkUpdate(false);
      var txt = document.getElementById('updateLabel').textContent;
      var spinning = document.getElementById('menuUpdate').classList.contains('is-checking');
      window.fetch = origFetch;
      st.checking = false; st.task = null; st.askResult = false;
      return (txt === '检查中…' && spinning)
        ? true : 'text=' + txt + ' spinning=' + spinning;
    });

    t('检查途中再点复用同一次请求', function () {
      var st = A.getUpdateState();
      st.checking = false; st.task = null; st.askResult = false;
      var calls = 0;
      var origFetch = window.fetch;
      window.fetch = function () { calls++; return new Promise(function () {}); };
      var first = A.checkUpdate(true);        // 开机自动检查
      var second = A.checkUpdate(false);      // 用户等不及点了一下
      var same = first === second;            // 同一次任务，没有另起一次
      var tracked = st.task === first;
      var asked = st.askResult;               // 结束后要弹窗给用户看
      window.fetch = origFetch;
      st.checking = false; st.task = null; st.askResult = false;
      return (same && tracked && asked === true)
        ? true : 'same=' + same + ' tracked=' + tracked + ' ask=' + asked;
    });

    t('检查结束标签能复原', function () {
      var st = A.getUpdateState();
      st.checking = false; st.hasUpdate = false; st.latest = null;
      A.setUpdateBadge(false);
      var txt = document.getElementById('updateLabel').textContent;
      return txt === '检查更新' ? true : 'text=' + txt;
    });

    /* ---- 重命名 / 贴边 / 尺寸 / 缩放 ---- */
    t('设置页里能改应用名', function () {
      var inp = document.getElementById('setName');
      return inp && inp.value.length > 0 ? true : '输入框为空';
    });
    t('缩放手柄存在且可交互', function () {
      var g = document.getElementById('resizeGrip');
      if (!g) return '缺少手柄';
      var cs = getComputedStyle(g);
      return (cs.display !== 'none' && parseFloat(cs.opacity) > 0.2)
        ? true : 'display=' + cs.display + ' opacity=' + cs.opacity;
    });
    t('缩放手柄在窗口右下角', function () {
      var g = document.getElementById('resizeGrip');
      var r = g.getBoundingClientRect();
      var gapR = window.innerWidth - r.right;
      var gapB = window.innerHeight - r.bottom;
      return (gapR >= 0 && gapR <= 8 && gapB >= 0 && gapB <= 10)
        ? true : '右边距=' + Math.round(gapR) + ' 下边距=' + Math.round(gapB);
    });

    /* ---- 待办置顶 ---- */
    t('置顶后排在列表最前', function () {
      A.todos = [
        { id: 'p1', title: '普通任务', priority: 'high', due: '', repeat: 'none', done: false, createdAt: 3 },
        { id: 'p2', title: '要钉住的任务', priority: 'low', due: '', repeat: 'none', done: false, createdAt: 1 }
      ];
      A.render();
      A.togglePin('p2');
      A.render();
      var first = document.querySelector('.todo-item .todo-title');
      return first && first.textContent === '要钉住的任务' ? true : '第一条=' + (first && first.textContent);
    });
    t('置顶项带 is-pinned 标记', function () {
      var el = document.querySelector('.todo-item.is-pinned');
      return el ? true : '没有 is-pinned';
    });
    t('图钉按钮反映置顶状态', function () {
      var btn = document.querySelector('.todo-item.is-pinned .pin-btn');
      return btn && btn.classList.contains('is-pinned') ? true : '按钮状态不对';
    });
    t('取消置顶后恢复原顺序', function () {
      A.togglePin('p2');
      A.render();
      var first = document.querySelector('.todo-item .todo-title');
      return first && first.textContent === '普通任务' ? true : '第一条=' + (first && first.textContent);
    });
    t('置顶数据会持久化', function () {
      A.togglePin('p2');
      var saved = JSON.parse(localStorage.getItem('todos') || '[]');
      var hit = saved.filter(function (x) { return x.id === 'p2'; })[0];
      return hit && hit.pinned === true ? true : 'saved=' + JSON.stringify(hit);
    });

    /* ---- 异常 ---- */
    t('无未捕获异常', function () {
      return window.__errors.length === 0 ? true : window.__errors.join('; ');
    });

    // 重命名 / 贴边 / 尺寸都走 Promise（callApi 与弹窗都是异步的），
    // 必须等微任务跑完再断言，否则读到的是点击前的旧值。
    setTimeout(function () {
      runAsync(R, t);
      document.title = R.join(' ;; ');
    }, 150);
  }

  function runAsync(R, t) {
    /* ---- 设置页里改名字 ---- */
    document.getElementById('btnSettings').click();
    document.getElementById('setName').value = '测试名称';
    document.getElementById('setNameSave').click();

    setTimeout(function () {
      t('改名字后小卡片标题已变', function () {
        var e = document.querySelector('.minibar-title');
        return e && e.textContent === '测试名称' ? true : 'text=' + (e && e.textContent);
      });
      t('改名字后侧边栏标题已变', function () {
        var e = document.querySelector('.brand-text h1');
        return e && e.textContent === '测试名称' ? true : 'text=' + (e && e.textContent);
      });

      /* ---- 自动贴边开关 ---- */
      var sw = document.getElementById('setSnap');
      var before = sw.classList.contains('is-on');
      sw.click();

      setTimeout(function () {
        var after = sw.classList.contains('is-on');
        sw.click();

        setTimeout(function () {
          var back = sw.classList.contains('is-on');
          t('设置页贴边开关可切换', function () {
            return (after !== before && back === before) ? true
              : 'before=' + before + ' after=' + after + ' back=' + back;
          });

          /* ---- 尺寸分段 ---- */
          var seg = document.getElementById('setSize');
          var btns = seg.querySelectorAll('button');
          btns[0].click();

          setTimeout(function () {
            t('尺寸分段切到紧凑后高亮', function () {
              return btns[0].classList.contains('is-active') ? true : '未高亮';
            });
            btns[1].click();
            setTimeout(function () {
              t('尺寸分段切回标准后高亮', function () {
                return btns[1].classList.contains('is-active') &&
                       !btns[0].classList.contains('is-active')
                  ? true : '状态没跟上';
              });
            }, 80);
          }, 80);
        }, 80);
      }, 80);
    }, 120);
    try {
      var A = window.__todoApp;
      var snap = A.todos.slice();
      t('添加区有分项按钮，且无多余归属下拉', function () {
        return !document.getElementById('inputParent') &&
          document.getElementById('subAddBtn') ? true : '分项入口异常';
      });
      A.todos = [{ id: 'pTest', title: '大项测试', priority: 'high', due: '2026-12-30',
        time: '', repeat: 'none', note: '', done: false, createdAt: Date.now(), category: '收集箱' }];
      A.render();
      var subBtn = document.querySelector('.sub-btn');
      if (subBtn) subBtn.click();
      t('事项后分项按钮直接弹出添加分项弹窗并预选大项', function () {
        var m = document.getElementById('subMask');
        return m && !m.hidden && document.getElementById('subParent').value === 'pTest'
          ? true : '弹窗未打开或预选不对';
      });
      document.getElementById('subText').value = '分项A';
      document.getElementById('subSave').click();
      var sub = A.todos.filter(function (x) { return x.parentId === 'pTest'; })[0];
      t('分项弹窗保存并继承大项字段', function () {
        return sub && sub.title === '分项A' && sub.priority === 'high' &&
          sub.due === '2026-12-30' && sub.category === '收集箱' ? true : JSON.stringify(sub);
      });
      t('保存分项后弹窗保持打开可继续添加', function () {
        return !document.getElementById('subMask').hidden &&
          document.getElementById('subText').value === '' ? true : '弹窗关闭或内容未清';
      });
      document.getElementById('subCancel').click();
      A.render();
      var subRow = document.querySelector('.todo-item.is-subtask');
      t('分项行不显示优先级或日期标签', function () {
        return subRow && subRow.querySelectorAll('.tag').length === 0 ? true : '分项行仍显示标签';
      });
      document.getElementById('subAddBtn').click();
      t('输入区＋分项按钮弹出添加分项弹窗', function () {
        return !document.getElementById('subMask').hidden ? true : '未弹出';
      });
      document.getElementById('subCancel').click();
      document.getElementById('inputText').value = '总任务X';
      document.getElementById('subAddBtn').click();
      var parentX = A.todos.filter(function (x) { return x.title === '总任务X' && !x.parentId; })[0];
      t('点＋分项先建总任务再预选该大项弹窗', function () {
        return parentX && !document.getElementById('subMask').hidden &&
          document.getElementById('subParent').value === parentX.id ? true : '逻辑不对';
      });
      document.getElementById('subText').value = '子任务Y';
      document.getElementById('subSave').click();
      t('分项弹窗保存给总任务加子任务', function () {
        return A.todos.some(function (x) { return x.title === '子任务Y' && x.parentId === parentX.id; })
          ? true : '没建分项';
      });
      A.todos = snap;
      A.render();
      if (A.todos.length) {
        var beforeDel = A.todos.slice();
        var firstTodo = beforeDel[0];
        A.removeNow(firstTodo.id);
        t('删除后显示撤销条', function () {
          var b = document.getElementById('undoBar');
          return b && !b.hidden && document.getElementById('undoText').textContent.indexOf('已删除') >= 0
            ? true : '未显示撤销条';
        });
        document.getElementById('undoBtn').click();
        t('点撤销恢复原位置与状态', function () {
          return A.todos.length === beforeDel.length && A.todos[0].id === firstTodo.id &&
            A.todos[0].title === firstTodo.title ? true : '未恢复';
        });
        A.todos = snap;
        A.render();
      }
      // 完成划掉动画、右键菜单、全完成庆祝
      A.todos = [
        {id:'c1',title:'唯一待办',priority:'medium',due:'2027-01-01',time:'',repeat:'none',note:'',done:false,createdAt:1,category:'收集箱',order:0}
      ];
      A.render();
      var row = document.querySelector('.todo-item[data-id="c1"]');
      if (row) {
        var ev = new MouseEvent('contextmenu', { bubbles: true, clientX: 80, clientY: 120 });
        row.dispatchEvent(ev);
        t('右键弹出任务菜单', function () {
          return !document.getElementById('ctxMenu').hidden &&
            document.getElementById('ctxPin').textContent === '置顶' ? true : '未弹出';
        });
        document.getElementById('ctxMenu').querySelector('[data-ctx="priority"][data-priority="high"]').click();
        t('右键设高优先级生效', function () {
          return A.todos[0] && A.todos[0].priority === 'high' ? true : '未改';
        });
      }
      var pendingChip = document.querySelector('.chip[data-filter="pending"]');
      if (pendingChip) pendingChip.click();
      A.toggle('c1');
      t('勾选完成先划掉再淡出', function () {
        var r = document.querySelector('.todo-item[data-id="c1"]');
        return r && r.classList.contains('is-done') &&
          r.classList.contains('is-completing') ? true : '未进入划掉退场';
      });
      A.todos.forEach(function (x) { x.done = true; });
      A.render();
      t('全部完成时显示庆祝画面与今日完成数', function () {
        var em = document.getElementById('emptyState');
        var sub = document.getElementById('emptySub').textContent;
        return !em.hidden && em.classList.contains('is-celebrate') &&
          sub.indexOf('今日已完成') >= 0 ? true : '未显示庆祝';
      });
      A.todos = snap;
      A.render();
    } catch (e) { R.push("ERR 分项检查 :: " + e.message); }
  }
  setTimeout(run, 1400);
})();
