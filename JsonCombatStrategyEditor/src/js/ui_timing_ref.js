/* 动作卡片内的只读“角色动作时序参考”
 * 数据来自构建期生成的 ACTION_TIMING_DATA，不在运行时读取外部文件。
 * 本模块只负责展示；不写回动作、条件、策略草稿或导出数据。
 */

const ACTION_TIMING_CATEGORIES = Object.freeze([
  { key: 'normal', label: '普通攻击' },
  { key: 'charged', label: '重击与下落攻击' },
  { key: 'skill', label: '元素战技' },
  { key: 'burst', label: '元素爆发' },
  { key: 'other', label: '其他' },
]);

const ACTION_TIMING_TRANSITIONS = Object.freeze([
  { key: 'attack', label: '普通攻击' },
  { key: 'charge', label: '重击' },
  { key: 'aim', label: '瞄准射击' },
  { key: 'low_plunge', label: '低空下落攻击' },
  { key: 'high_plunge', label: '高空下落攻击' },
  { key: 'skill', label: '元素战技' },
  { key: 'burst', label: '元素爆发' },
  { key: 'dash', label: '冲刺' },
  { key: 'jump', label: '跳跃' },
  { key: 'walk', label: '移动' },
  { key: 'swap', label: '换人' },
]);

/** 把数据里的帧数规整为非负整数；缺失/非法值一律返回 null，绝不当作 0。 */
function actionTimingFrame(value) {
  return (typeof value === 'number' && Number.isFinite(value) && value >= 0) ? Math.round(value) : null;
}

/** 事件条数（不是时间值）。 */
function actionTimingCount(value) {
  return (typeof value === 'number' && Number.isFinite(value) && value >= 0) ? Math.round(value) : null;
}

function actionTimingTimeHtml(value) {
  const frames = actionTimingFrame(value);
  if (frames === null) return '<span class="tref-none">—</span>';
  // 参考表的秒按百分位向上取整（不是四舍五入）。frames 是 actionTimingFrame 规整后的非负整数：
  // 直接以“百分之一秒”为单位做整数运算，避免 (frames / 60).toFixed(2) 的浮点/舍入误差。
  // 例：14f→0.24s、95f→1.59s、1080f→18.00s；整秒与 0 帧不受影响。
  const hundredths = Math.floor((frames * 100 + 59) / 60);
  const seconds = `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
  return `<span class="tref-time"><span class="tref-sec">${seconds} 秒</span><span class="tref-fr">（${frames} 帧）</span></span>`;
}

function actionTimingCountHtml(value) {
  const count = actionTimingCount(value);
  if (count === null) return '<span class="tref-none">—</span>';
  return `<span class="tref-count">${count} 次</span>`;
}

function actionTimingValueHtml(row, value) {
  return row && row.kind === 'count' ? actionTimingCountHtml(value) : actionTimingTimeHtml(value);
}

/**
 * 上表的视图模型。
 * 首次/效果只显示一个值；冷却默认“技能冷却开始延时”，单值仅“技能冷却时间”，
 * 只有同一动作变体存在不同冷却值时才分别显示“技能冷却时间（最小）/（最大）”，只渲染数值不输出说明长文；
 * v0.43：表内至少一列是 dynamic/event 时，开始行唯一改称“技能冷却开始延时（最小）”，该列显示 start.minFrame；
 * 同表其他列仍保留各自既有开始值（不隐藏），其他表标签/数值不动；
 * v0.41：动作带生成器声明的末次 hitmark（lastHit）时，在“首次发射/击中”后紧接“末次发射/击中”一行；
 * 仅当当前表至少一列有值时出现，无值列沿用原有空值占位。
 * 能量、微粒、特殊资源另给“末次”“总次数”独立行。
 * 返回 [{ key,label,kind:'time'|'count',secondary,values:[原始帧数或条数|null] }]
 */
/** 上表可见事件：优先取生成器按类别/归因过滤后的 display，旧数据回落到原始字段。 */
function actionTimingVisibleEvent(action, field) {
  if (!action) return null;
  const display = action.display;
  if (display && Object.prototype.hasOwnProperty.call(display, field)) return display[field];
  return action[field];
}

function actionTimingUpperRows(actions, category) {
  const list = Array.isArray(actions) ? actions : [];
  const active = category || ((list[0] && list[0].category) || '');
  const rows = [];
  const eventTriplet = (keyBase, label, pick) => {
    const events = list.map((a) => { try { return pick(a || {}); } catch (e) { return null; } });
    rows.push({
      key: keyBase + ':first', label, kind: 'time', secondary: false,
      values: events.map((e) => actionTimingFrame(e ? e.first : null)),
    });
    rows.push({
      key: keyBase + ':last', label: label + '（末次）', kind: 'time', secondary: true,
      values: events.map((e) => actionTimingFrame(e ? e.last : null)),
    });
    rows.push({
      key: keyBase + ':count', label: label + '（总次数）', kind: 'count', secondary: true,
      values: events.map((e) => actionTimingCount(e ? e.count : null)),
    });
  };

  rows.push({
    key: 'hit', label: '首次发射/击中', kind: 'time', secondary: false,
    values: list.map((a) => actionTimingFrame(a ? a.hit : null)),
  });
  const lastHitValues = list.map((a) => actionTimingFrame(a ? a.lastHit : null));
  if (lastHitValues.some((v) => v !== null)) {
    rows.push({
      key: 'hitLast', label: '末次发射/击中', kind: 'time', secondary: true,
      values: lastHitValues,
    });
  }

  // 每个可见效果名只占一行（动作轴里同一效果可能有多个内部实例键，显示名和类别相同），
  // 同一动作内多次出现时只取最早的开始帧；不同动作列共用该行。
  const effects = new Map();
  for (const a of list) {
    for (const e of ((a && Array.isArray(a.effects)) ? a.effects : [])) {
      if (!e) continue;
      const cat = String(e.cat || '');
      const name = String(e.name || '未命名效果');
      const id = cat + '\u0000' + name;
      if (!effects.has(id)) effects.set(id, { name, cat, rowLabel: String(e.rowLabel || '') });
    }
  }
  for (const [id, e] of effects) {
    rows.push({
      key: 'effect:' + e.cat + '::' + e.name,
      label: e.rowLabel || ((e.cat ? e.cat + ' · ' : '') + e.name + ' 开始延时'),
      kind: 'time', secondary: false,
      values: list.map((a) => {
        let earliest = null;
        for (const f of ((a && Array.isArray(a.effects)) ? a.effects : [])) {
          if (!f || String(f.cat || '') + '\u0000' + String(f.name || '未命名效果') !== id) continue;
          const start = actionTimingFrame(f.start);
          if (start !== null && (earliest === null || start < earliest)) earliest = start;
        }
        return earliest;
      }),
    });
  }

  // 普通攻击与重击/下落只保留首次命中与效果行；其冷却/能量/资源/粒子属于背景或误归因，不渲染。
  if (active === 'normal' || active === 'charged') return rows;

  eventTriplet('energy', '元素能量消耗', (a) => actionTimingVisibleEvent(a, 'energyConsume') || null);

  const resourceRows = (field, kindLabel, keyPart) => {
    const resources = new Map();
    for (const a of list) {
      const arr = actionTimingVisibleEvent(a, field);
      for (const e of (Array.isArray(arr) ? arr : [])) {
        if (!e || e.resource === null || e.resource === undefined) continue;
        const id = String(e.resource);
        if (!resources.has(id)) resources.set(id, String(e.name || '特殊资源'));
      }
    }
    for (const [id, name] of resources) {
      eventTriplet(
        `resource:${keyPart}:${id}`,
        name + kindLabel,
        (a) => {
          const visible = actionTimingVisibleEvent(a, field);
          const arr = Array.isArray(visible) ? visible : [];
          return arr.find((e) => e && String(e.resource) === id) || null;
        },
      );
    }
  };

  resourceRows('resourceConsume', '消耗', 'consume');
  eventTriplet('particles', '元素微粒获取', (a) => actionTimingVisibleEvent(a, 'particleGain') || null);
  resourceRows('resourceGain', '获取', 'gain');

  // v0.37：cooldownSpec 只作为内部数值源；展示恢复 v0.36 紧凑纯数字约定。
  // 每列只读取自己的 cooldownSpec，绝不按动作变体族跨列聚合 raw，也不渲染 notes/事件文字。
  const cooldownSpecOf = (a) => (a && a.cooldownSpec && typeof a.cooldownSpec === 'object') ? a.cooldownSpec : null;
  const cooldownStartIsDynamic = (a) => {
    const spec = cooldownSpecOf(a);
    return !!(spec && spec.mode === 'dynamic' && spec.start && spec.start.kind === 'event');
  };
  const cooldownStartOf = (a) => {
    const spec = cooldownSpecOf(a);
    const start = spec && spec.start;
    if (!start) return null;
    if (start.kind === 'frame') return actionTimingFrame(start.frame);
    // v0.43：只有 dynamic/event 显示动态开始延时的显式最小值；其余 event/none/lockout 仍为—。
    if (spec.mode === 'dynamic' && start.kind === 'event') return actionTimingFrame(start.minFrame);
    return null;
  };
  const cooldownValuesOf = (a) => {
    const spec = cooldownSpecOf(a);
    if (!spec) return [];
    const d = spec.duration || {};
    const nums = [];
    const add = (v) => { const f = actionTimingFrame(v); if (f !== null) nums.push(f); };
    if (spec.mode === 'fixed') {
      if (d.kind === 'fixed') add(d.frame);
    } else if (spec.mode === 'conditional') {
      // 条件替代值只取有限数字（如 Escoffier 的 900 + null 仍是单值）；去重排序后作为该列的最小/最大。
      const options = d.kind === 'options' && Array.isArray(d.options) ? d.options : [];
      for (const opt of options) if (opt) add(opt.frame);
    } else if (spec.mode === 'dynamic' && d.kind === 'dynamic') {
      // 动态范围以 minFrame/maxFrame 为边界；耗尽 autoFrame 只参与最大值，不能把下界拉低（Tartaglia 360/2160+2700 → 360/2700）。
      const bounds = [actionTimingFrame(d.minFrame), actionTimingFrame(d.maxFrame)].filter((v) => v !== null);
      if (bounds.length) {
        const lo = Math.min(...bounds);
        let hi = Math.max(...bounds);
        const auto = actionTimingFrame(d.autoFrame);
        if (auto !== null && auto > hi) hi = auto;
        return lo === hi ? [lo] : [lo, hi];
      }
      return [];
    }
    // lockout/none 没有正式冷却；不把退场锁定或共享冷却文案当成数值。
    return [...new Set(nums)].sort((x, y) => x - y);
  };
  const cooldownValues = list.map(cooldownValuesOf);
  const hasMultiCooldown = cooldownValues.some((v) => v.length > 1);
  const hasSingleCooldown = cooldownValues.some((v) => v.length === 1);
  const hasDynamicStart = list.some(cooldownStartIsDynamic);
  rows.push({
    key: 'cooldown:start', label: hasDynamicStart ? '技能冷却开始延时（最小）' : '技能冷却开始延时', kind: 'time', secondary: false,
    values: list.map(cooldownStartOf),
  });
  // 动态开始延时用（最小）唯一替代原标签，同一表不同时出现两行；固定帧值、非动态列与全部冷却时间行原样保留。
  if (!hasMultiCooldown) {
    // 当前表没有任何多值列：只显示单值“技能冷却时间”一行，不制造空的（最小）/（最大）行。
    rows.push({
      key: 'cooldown:time', label: '技能冷却时间', kind: 'time', secondary: false,
      values: cooldownValues.map((v) => v.length === 1 ? v[0] : null),
    });
  } else {
    // 仅当当前表至少一列多值时，才出现（最小）/（最大）两行；多值列在这两行显示 min/max。
    // 单值列仍只在“技能冷却时间”一行显示，不在这两行重复；全表没有单值列时不新增全—的“技能冷却时间”空行。
    if (hasSingleCooldown) {
      rows.push({
        key: 'cooldown:time', label: '技能冷却时间', kind: 'time', secondary: false,
        values: cooldownValues.map((v) => v.length === 1 ? v[0] : null),
      });
    }
    rows.push({
      key: 'cooldown:min', label: '技能冷却时间（最小）', kind: 'time', secondary: false,
      values: cooldownValues.map((v) => v.length > 1 ? v[0] : null),
    });
    rows.push({
      key: 'cooldown:max', label: '技能冷却时间（最大）', kind: 'time', secondary: false,
      values: cooldownValues.map((v) => v.length > 1 ? v[v.length - 1] : null),
    });
  }
  return rows;
}

function actionTimingTransitionVisible(action, key) {
  if (!action) return false;
  const visible = action.transitionsVisible;
  if (visible && typeof visible === 'object' && Object.prototype.hasOwnProperty.call(visible, key)) {
    return visible[key] === true;
  }
  // 兼容没有可见性标记的旧数据：有原始值即可见。
  return !!(action.transitions && action.transitions[key] !== null && action.transitions[key] !== undefined);
}

function actionTimingTransitionValue(action, key) {
  if (!action) return null;
  if (action.visibleTransitions && typeof action.visibleTransitions === 'object'
    && Object.prototype.hasOwnProperty.call(action.visibleTransitions, key)) {
    return action.visibleTransitions[key];
  }
  return action.transitions ? action.transitions[key] : null;
}

/** 下表：只渲染本组动作确有可见后接目标的行；隐藏目标不给单元格数值。 */
function actionTimingLowerRows(actions) {
  const list = Array.isArray(actions) ? actions : [];
  const rows = ACTION_TIMING_TRANSITIONS
    .filter(({ key }) => list.some((a) => actionTimingTransitionVisible(a, key)))
    .map(({ key, label }) => ({
      key: 'to:' + key,
      label: '后接' + label,
      kind: 'time', secondary: false,
      values: list.map((a) => actionTimingTransitionVisible(a, key)
        ? actionTimingFrame(actionTimingTransitionValue(a, key))
        : null),
    }));
  // 极少数“按键替换”动作（v4.3 莉奈娅）：E键/普攻键在窗口内并不进入普通动作，
  // 不能把原帧表数字冒充成“后接普攻/后接E技能”。用独立行明确写出按键→实际特殊动作；
  // 普通动作目标行仍由上方白名单/实测取消规则控制，不把特殊动作混进 ACTION_TIMING_TRANSITIONS。
  const keyLabels = [];
  for (const a of list) {
    const arr = a && Array.isArray(a.keyTransitions) ? a.keyTransitions : [];
    for (const kt of arr) if (kt && kt.label && !keyLabels.includes(kt.label)) keyLabels.push(kt.label);
  }
  for (let i = 0; i < keyLabels.length; i++) {
    const label = keyLabels[i];
    rows.push({
      key: 'to:keymap:' + i, label, kind: 'time', secondary: false,
      values: list.map((a) => {
        const hit = a && Array.isArray(a.keyTransitions) ? a.keyTransitions.find((kt) => kt && kt.label === label) : null;
        return hit ? actionTimingFrame(hit.frame) : null;
      }),
    });
  }
  return rows;
}

function actionTimingActionLabelHtml(action) {
  let cond = action && action.conditions;
  if (typeof cond === 'string') cond = cond ? [cond] : [];
  if (!Array.isArray(cond)) cond = [];
  const condText = cond.map((x) => String(x || '')).filter(Boolean).join('；');
  return '<span class="tref-actname">' + esc(String((action && action.label) || '未命名动作')) + '</span>'
    + (condText ? '<div class="tref-cond">' + esc(condText) + '</div>' : '');
}

function actionTimingTableHtml(kind, title, actions, rows) {
  const list = Array.isArray(actions) ? actions : [];
  const tableKind = String(kind || '');
  const head = '<thead><tr><th scope="col" class="tref-corner">数据项</th>'
    + list.map((a) => '<th scope="col">' + actionTimingActionLabelHtml(a) + '</th>').join('')
    + '</tr></thead>';
  const body = rows.map((row) => {
    const cls = row.secondary ? ' class="tref-secondary"' : '';
    const cells = row.values.map((v) => '<td class="tref-val">' + actionTimingValueHtml(row, v) + '</td>').join('');
    return `<tr${cls} data-tref-row="${attr(row.key)}"><th scope="row" class="tref-rowhead">${esc(row.label)}</th>${cells}</tr>`;
  }).join('');
  return '<div class="tref-block">'
    + `<div class="tref-tabletitle">${esc(title)}</div>`
    + `<div class="tref-tablewrap"><table class="tref-table" data-tref-table="${attr(tableKind)}" aria-label="${attr(title)}">`
    + head + '<tbody>' + body + '</tbody></table></div></div>';
}

function actionTimingCategoryFor(act) {
  const saved = state.ui.timingRefCats && act ? state.ui.timingRefCats[act.id] : '';
  return ACTION_TIMING_CATEGORIES.some((c) => c.key === saved) ? saved : 'normal';
}

function actionTimingResolveCharacter(name) {
  const raw = String(name || '');
  if (!raw) return { kind: 'virtual', who: raw, resolved: raw };
  let resolved = raw;
  if (raw === '旅行者' && typeof tlSimCharKey === 'function') {
    try { resolved = String(tlSimCharKey(raw) || raw); } catch (e) { resolved = raw; }
  }
  const data = (typeof ACTION_TIMING_DATA !== 'undefined' && ACTION_TIMING_DATA) ? ACTION_TIMING_DATA : null;
  const entry = data && data.chars && data.chars[resolved] ? data.chars[resolved] : null;
  if (entry) return { kind: 'timeline', who: raw, resolved, entry, data };
  const fb = data && data.fallback && data.fallback[raw] ? data.fallback[raw] : null;
  if (fb) return { kind: 'fallback', who: raw, resolved: raw, entry: fb, data };
  return { kind: 'missing', who: raw, resolved, data };
}

function actionTimingFallbackHtml(name, entry) {
  let skill = actionTimingFrame(entry && entry.cooldowns ? entry.cooldowns.skill : null);
  let burst = actionTimingFrame(entry && entry.cooldowns ? entry.cooldowns.burst : null);
  if (skill === null && burst === null) {
    return '<div class="tref-empty">暂无可用时序/冷却数据。该角色的动作时序与技能冷却均未收录。</div>';
  }
  return '<div class="tref-context">当前角色：' + esc(name) + ' · 仅有技能冷却参考</div>'
    + '<div class="tref-tablewrap"><table class="tref-table tref-fallback-table" data-tref-table="fallback" aria-label="技能冷却时间">'
    + '<thead><tr><th scope="col" class="tref-corner">数据项</th><th scope="col">元素战技</th><th scope="col">元素爆发</th></tr></thead>'
    + '<tbody><tr><td class="tref-rowhead">技能冷却时间</td>'
    + `<td class="tref-val">${actionTimingTimeHtml(skill)}</td><td class="tref-val">${actionTimingTimeHtml(burst)}</td>`
    + '</tr></tbody></table></div>'
    + '<div class="tref-footnote">技能冷却取官方面板数值并按 60 fps 换算；该角色的动作命中、效果、资源与后摇时序暂无提取数据，不作推测。</div>';
}

function actionTimingTimelineHtml(act, resolved, entry) {
  const who = String(act && act.character || '');
  // 数据层保留了全部 TL 规范化候选供日后筛选；“其他”只允许冲刺、跳跃，行走永不上表。
  const actions = Array.isArray(entry.actions) ? entry.actions.filter((a) => a && a.a !== 'walk' && a.category !== 'walk') : [];
  const requested = actionTimingCategoryFor(act);
  const active = ACTION_TIMING_CATEGORIES.some((c) => c.key === requested) ? requested : 'normal';
  const shown = actions.filter((a) => a.category === active);
  const chips = ACTION_TIMING_CATEGORIES.map((c) => {
    const on = c.key === active;
    return `<button type="button" class="chip${on ? ' on' : ''}" data-act="timing-ref-cat" data-id="${attr(act.id)}" data-category="${attr(c.key)}" aria-pressed="${on ? 'true' : 'false'}">${esc(c.label)}</button>`;
  }).join('');
  let html = '';
  if (who === '旅行者') {
    html += `<div class="tref-context">当前参考：${esc(resolved)}。旅行者元素跟随“动作轴预览”的时间轴模拟设置；需要时可在那里切换。</div>`;
  } else {
    html += `<div class="tref-context">当前角色：${esc(resolved)}</div>`;
  }
  html += `<div class="tref-cats" role="group" aria-label="动作类别">${chips}</div>`;
  if (!shown.length) {
    html += '<div class="tref-empty">该角色在此类别下暂无可展示的动作时序。</div>';
  } else if (active === 'other') {
    html += actionTimingTableHtml('lower', '后摇可取消延时', shown, actionTimingLowerRows(shown));
  } else {
    html += actionTimingTableHtml('upper', '动作时序', shown, actionTimingUpperRows(shown));
    html += actionTimingTableHtml('lower', '后摇可取消延时', shown, actionTimingLowerRows(shown));
  }
  html += '<div class="tref-footnote">'
    + '<div>时间均从本动作起手起算；未标注“（末次）”“（总次数）”的为首次值，冷却时间为不叠加冷却缩减的基础值。</div>'
    + '<div>数据基准为：0命、天赋全部10级、100%攻速、无卡肉延时、0距离木桩。以60fps为帧率基准。由于数据的提取和后处理可能存在错误，且实际游戏中帧率不一定稳定60帧，因此数据仅供参考</div>'
    + '<div>效果仅列动作轴预览中可见的0命效果；末次与总次数按去重后的观测事件计算，可能存在伪影。</div>'
    + '<div>列名下方的小字是该时序变体测量时的状态或形态条件；同一动作在不同条件下可能单列一行。</div>'
    + '<div>首次发射/击中行对应的时间，对投射物来说是最小发射延时，其他情况指最小击中出伤延时，实际发射/击中延时受按键时长和帧率影响。后接某种动作的行所对应的时间，表示的是最早可执行该种动作的时间。</div>'
    + '</div>';
  return html;
}

/** 在角色动作卡片的“动作指令”区调用。默认不输出 open。 */
function renderActionTimingReference(act) {
  if (!act) return '';
  const detailsKey = `${act.id}:timingRef`;
  let inner = '';
  let info = actionTimingResolveCharacter(act.character);
  if (info.kind === 'virtual') {
    inner = '<div class="tref-empty">“当前角色”会随实际出战角色变化，没有唯一参考表。请到具体角色的动作卡片中查看。</div>';
  } else if (info.kind === 'timeline') {
    inner = actionTimingTimelineHtml(act, info.resolved, info.entry);
  } else if (info.kind === 'fallback') {
    inner = actionTimingFallbackHtml(info.who, info.entry);
  } else if (!info.data) {
    inner = '<div class="tref-empty">时序参考数据尚未加载。</div>';
  } else {
    inner = '<div class="tref-empty">暂无可用时序/冷却数据。该角色尚未收录动作时序，也没有可回落的技能冷却。</div>';
  }
  return `<details class="det sub tref-details" data-details="${attr(detailsKey)}"${detailOpen(detailsKey, false) ? ' open' : ''}>`
    + '<summary>角色动作时序参考</summary>'
    + `<div class="tref-box">${inner}</div></details>`;
}
