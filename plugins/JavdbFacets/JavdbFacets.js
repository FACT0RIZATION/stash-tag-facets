/*
 * JavdbFacets — 把 Stash 的场景筛选做成 JavDB 的「類別」facet 面板。
 * 规则：所有「没有父标签、且有子标签」的标签自动成为一行 facet；子标签即选项。
 * 多选默认 OR，可切 AND；结果区为插件自绘封面墙（Stash 0.32 前端不支持 URL 驱动筛选）。
 */
(function () {
  "use strict";
  if (window.__jfBooted) return;
  window.__jfBooted = true;

  var PLUGIN_ID = "JavdbFacets";
  var CFG = { union: false, excludeParents: "", maxChips: 14, pageSize: 36, rows: "", descendants: true, rules: "", autoTag: false };

  /* 调试标记：挂在 <html> 上，方便排查"脚本到底跑没跑/挂没挂上" */
  function dbg(k, v) {
    try { document.documentElement.setAttribute("data-jf-" + k, String(v)); } catch (e) {}
  }
  dbg("boot", 1);

  /* ------------------------------------------------------------------ gql */
  function gql(query, variables) {
    return fetch("/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ query: query, variables: variables || {} })
    }).then(function (r) {
      return r.json();
    }).then(function (j) {
      if (j.errors && j.errors.length) {
        throw new Error(j.errors.map(function (e) { return e.message; }).join("; "));
      }
      return j.data;
    });
  }

  var Q_TAGS = 'query { findTags(filter: { per_page: -1, sort: "name", direction: ASC }) {' +
    ' tags { id name sort_name parents { id } children { id name sort_name } } } }';

  var Q_SCENES = 'query ($filter: FindFilterType!, $scene_filter: SceneFilterType) {' +
    ' findScenes(filter: $filter, scene_filter: $scene_filter) {' +
    '  count scenes { id title date created_at updated_at rating100 organized studio { id name }' +
    '   paths { screenshot } files { duration } } } }';

  /* 首页用：只列顶层合集（没有父合集） */
  var Q_GROUPS = 'query ($filter: FindFilterType!, $group_filter: GroupFilterType) {' +
    ' findGroups(filter: $filter, group_filter: $group_filter) {' +
    '  count groups { id name date created_at updated_at rating100 scene_count sub_group_count front_image_path' +
    '   studio { id name } tags { id name } } } }';

  /* 自动打标签：拉全库场景的路径与现有标签，在浏览器里跑规则，再按需补标签 */
  var Q_SCAN = 'query ($filter: FindFilterType!) {' +
    ' findScenes(filter: $filter) { count scenes { id tags { id } files { path } } } }';

  var M_SCENE_TAGS = 'mutation ($id: ID!, $tags: [ID!]) {' +
    ' sceneUpdate(input: { id: $id, tag_ids: $tags }) { id } }';

  var M_TAG_CREATE = 'mutation ($name: String!, $parents: [ID!]) {' +
    ' tagCreate(input: { name: $name, parent_ids: $parents }) { id name } }';

  var HOME_PATH = "/jfhome";

  /* --------------------------------------------------------------- state */
  var S = {
    cfg: Object.assign({}, CFG),
    facets: [],
    selected: new Map(),
    union: false,
    exclude: false,
    q: "",
    sort: "created_at", dir: "DESC",
    page: 1, pageSize: 36, total: 0, scenes: [], groups: [], homeItems: [],
    homeKind: "all",   /* 首页显示：all=合集+散片，group=只要合集，scene=只要散片 */
    childGroupIds: null,
    mode: null,
    loading: false, token: 0,
    mounted: false, expanded: new Set(), expandedTags: new Set(),
    el: {}, io: null
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function hms(sec) {
    if (!sec) return "";
    sec = Math.round(sec);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = (h > 0 ? ("0" + m).slice(-2) : m);
    return (h > 0 ? h + ":" : "") + mm + ":" + ("0" + s).slice(-2);
  }

  /* --------------------------------------------------------------- config */
  function loadConfig() {
    return gql("query { configuration { plugins } }").then(function (d) {
      var p = (d.configuration && d.configuration.plugins && d.configuration.plugins[PLUGIN_ID]) || {};
      function pick(k) {
        if (p["c_" + k] !== undefined) return p["c_" + k];
        return p[k];
      }
      var un = pick("union");
      S.cfg.union = (un === true || un === "true");
      S.cfg.excludeParents = String(pick("excludeParents") || "");
      var mc = parseInt(pick("maxChips"), 10);
      S.cfg.maxChips = (mc > 0 ? mc : 14);
      var ps = parseInt(pick("pageSize"), 10);
      S.cfg.pageSize = (ps > 0 ? ps : 36);
      S.cfg.rows = String(pick("rows") || "");
      S.cfg.rules = String(pick("rules") || "");
      var at = pick("autoTag");
      S.cfg.autoTag = (at === true || at === "true");
      var dsc = pick("descendants");
      S.cfg.descendants = (dsc === undefined || dsc === null) ? true : (dsc === true || dsc === "true");
      S.union = S.cfg.union;
      S.pageSize = S.cfg.pageSize;
    }).catch(function () { /* 用默认值 */ });
  }

  /* 按设置的顺序/显示名排列 facet 行；没列出的按名字追加在后面 */
  function orderFacets(facets) {
    var spec = String(S.cfg.rows || "").trim();
    var byName = {};
    facets.forEach(function (f) { byName[String(f.name).toLowerCase()] = f; });
    var used = {};
    var listed = [];
    if (spec) {
      spec.split(/[;；]/).forEach(function (item) {
        var s = String(item || "").trim();
        if (!s) return;
        var parts = s.split(/[:：]/);
        var key = String(parts[0] || "").trim().toLowerCase();
        var alias = String(parts.slice(1).join(":") || "").trim();
        var f = byName[key];
        if (!f || used[f.id]) return;
        used[f.id] = true;
        listed.push({ id: f.id, name: alias || f.name, tree: f.tree, children: f.children });
      });
    }
    var rest = facets.filter(function (f) { return !used[f.id]; });
    rest.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    return listed.concat(rest);
  }

  function loadFacets() {
    return gql(Q_TAGS).then(function (d) {
      var tags = (d.findTags && d.findTags.tags) || [];
      var skip = {};
      S.cfg.excludeParents.split(",").forEach(function (s) {
        var v = s.trim();
        if (v) skip[v] = true;
      });
      var facets = [];
      var emptyParents = [];
      var byId = {};
      tags.forEach(function (t) { byId[String(t.id)] = t; });

      function sortKids(list) {
        return list.slice().sort(function (a, b) {
          return String(a.sort_name || a.name).localeCompare(String(b.sort_name || b.name));
        });
      }

      /* 递归建树：孙级标签也读得到，因为扁平列表里每个标签都带自己的 children */
      function buildTree(list, level) {
        return sortKids(list).map(function (c) {
          var full = byId[String(c.id)] || c;
          var sub = full.children || [];
          return {
            id: String(c.id),
            name: c.name,
            level: level,
            children: sub.length ? buildTree(sub, level + 1) : []
          };
        });
      }

      tags.forEach(function (t) {
        var hasParent = t.parents && t.parents.length > 0;
        var kids = (t.children || []).slice();
        if (hasParent) return;
        if (!kids.length) { emptyParents.push(t.name); return; }
        if (skip[String(t.id)] || skip[t.name]) return;
        facets.push({ id: String(t.id), name: t.name, tree: buildTree(kids, 1), children: kids });
      });
      S.facets = orderFacets(facets);
      S.emptyParents = emptyParents;
      // 清理已不存在的选中项（含孙级标签）
      function allIds(nodes, out) {
        (nodes || []).forEach(function (n) { out.add(n.id); allIds(n.children, out); });
        return out;
      }
      S.selected.forEach(function (ids, fid) {
        var f = facets.filter(function (x) { return x.id === fid; })[0];
        if (!f) { S.selected.delete(fid); return; }
        var valid = allIds(f.tree, new Set());
        ids.forEach(function (id) { if (!valid.has(id)) ids.delete(id); });
        if (!ids.size) S.selected.delete(fid);
      });
    });
  }

  /* ------------------------------------------------------------- filtering */
  function selectionCount() {
    var n = 0;
    S.selected.forEach(function (ids) { n += ids.size; });
    return n;
  }

  /* Stash 的 scene_filter.tags 只接受一个 HierarchicalMultiCriterionInput（不接受数组），
     所以所有选中标签合成一个条件：默认交集 = INCLUDES_ALL（全都要有），勾「并集」时 = INCLUDES（有任意一个）。
     每行只选一个时，INCLUDES_ALL 正好等价于 JavDB「行与行 AND」的语义。 */
  /* 交集 / 并集 / 补集（排除）三档，都靠同一个 tags 条件表达：
     - 默认（交集）：INCLUDES_ALL，选中的标签必须同时具备
     - 并集：INCLUDES，命中任意一个
     - 补集：EXCLUDES，一个都不含（CriterionModifier 里没有 EXCLUDES_ALL，别写） */
  function tagsModifier() {
    if (S.exclude) return "EXCLUDES";
    return S.union ? "INCLUDES" : "INCLUDES_ALL";
  }

  function buildSceneFilter() {
    var ids = [];
    S.selected.forEach(function (set) {
      set.forEach(function (id) { ids.push(Number(id)); });
    });
    if (!ids.length) return null;
    return {
      tags: {
        value: ids,
        modifier: tagsModifier(),
        /* depth≠0 才会把挂在子孙标签上的片子一起算进来（实测 depth:-1 已包含整棵子树） */
        depth: S.cfg.descendants === false ? 0 : -1
      }
    };
  }

  /* 首页用的合集筛选：所有选中标签合成一个层级条件 + 只要顶层合集 */
  function buildGroupFilter() {
    var base = buildSceneFilter() || {};
    var f = { containing_group_count: { value: 0, modifier: "EQUALS" } };
    if (base.tags) f.tags = base.tags;
    return f;
  }

  /* 首页的散片：只要「不属于任何合集」的短片（IS_NULL 是唯一有效的写法，EXCLUDES [] 不过滤） */
  function buildHomeSceneFilter() {
    var base = buildSceneFilter() || {};
    var f = { groups: { value: [], modifier: "IS_NULL" } };
    if (base.tags) f.tags = base.tags;
    return f;
  }

  /* 合集：动态绑定 tag 的那一套 */
  function toggleChip(facetId, tagId) {
    var ids = S.selected.get(facetId);
    if (!ids) { ids = new Set(); S.selected.set(facetId, ids); }
    if (ids.has(tagId)) ids.delete(tagId); else ids.add(tagId);
    if (!ids.size) S.selected.delete(facetId);
  }

  function clearFacet(facetId) {
    S.selected.delete(facetId);
  }

  function clearAll() {
    S.selected.clear();
    S.q = "";
    if (S.el.q) S.el.q.value = "";
  }

  /* ------------------------------------------------------------ rendering */
  /* 一个标签节点：chip + (有子标签时的) 展开按钮 + 展开后的子标签（同级内联缩进） */
  function nodeHtml(f, node, sel) {
    var on = sel.has(node.id);
    var hasKids = node.children && node.children.length > 0;
    var open = hasKids && (S.expandedTags.has(node.id) || on);
    var s = '<span class="jf-node jf-lv' + node.level + '">';
    s += '<button type="button" class="jf-chip' + (on ? " is-on" : "") + '" data-facet="' + esc(f.id) +
      '" data-tag="' + esc(node.id) + '" title="' + esc(node.name) + '">' + esc(node.name) + "</button>";
    if (hasKids) {
      s += '<button type="button" class="jf-caret' + (open ? " is-open" : "") + '" data-toggle="' + esc(node.id) +
        '" title="展开/收起子标签（' + node.children.length + '）">' + (open ? "−" : "+") + "</button>";
      if (open) {
        s += '<span class="jf-children">' +
          node.children.map(function (c) { return nodeHtml(f, c, sel); }).join("") + "</span>";
      }
    }
    s += "</span>";
    return s;
  }

  function chipsHtml(f) {
    var sel = S.selected.get(f.id) || new Set();
    var allOn = sel.size === 0;
    var html = '<button type="button" class="jf-chip jf-chip-all' + (allOn ? " is-on" : "") +
      '" data-facet="' + esc(f.id) + '" data-tag="">全部</button>';
    var max = S.cfg.maxChips;
    var tree = f.tree || [];
    var expanded = S.expanded.has(f.id);
    var shown = (expanded || tree.length <= max) ? tree : tree.slice(0, max);
    html += shown.map(function (n) { return nodeHtml(f, n, sel); }).join("");
    if (tree.length > max) {
      html += '<button type="button" class="jf-chip jf-chip-more" data-facet="' + esc(f.id) +
        '" data-more="1">' + (expanded ? "收起" : "更多 +" + (tree.length - max)) + "</button>";
    }
    return html;
  }

  function renderRows() {
    if (!S.el.rows) return;
    if (!S.facets.length) {
      var ep = (S.emptyParents || []).slice(0, 10);
      var tip = ep.length
        ? '<div class="jf-hint">已建好的父标签：' + esc(ep.join("、")) +
          '。把子标签挂到它们下面，这里就会自动出现对应的行（标签页 → 编辑父标签 → 子标签）。</div>'
        : "";
      S.el.rows.innerHTML = '<div class="jf-empty">还没有「父标签 + 子标签」结构。' + tip + "</div>";
      return;
    }
    S.el.rows.innerHTML = S.facets.map(function (f) {
      return '<div class="jf-row"><div class="jf-label" title="' + esc(f.name) + '">' + esc(f.name) +
        '</div><div class="jf-chips">' + chipsHtml(f) + "</div></div>";
    }).join("");
  }

  /* 当前页面：首页（合集） / 短片页 / 其它 */
  function currentMode() {
    var p = window.location.pathname;
    if (p === HOME_PATH) return "home";
    if (/^\/scenes\/?$/.test(p)) return "scenes";
    return null;
  }

  /* 列表页宿主：短片页挂在工具栏父节点里，首页挂在插件路由渲染出来的容器里 */
  function host() {
    if (currentMode() === "home") {
      return document.querySelector(".jf-home-root") || document.querySelector(".jf-home-pad");
    }
    var tb = document.querySelector(".filtered-list-toolbar");
    if (tb && tb.parentElement) return tb.parentElement;
    return document.querySelector(".filtered-list") || null;
  }

  function renderBarState() {
    var n = selectionCount();
    /* 短片页：只要选了标签或输入了搜索词，就由插件接管结果区 */
    var active = n > 0 || (S.mode === "scenes" && !!S.q);
    var h = host();
    var home = S.mode === "home";
    if (h && !home) h.classList.toggle("jf-active", active);
    if (S.el.wrap) {
      S.el.wrap.classList.toggle("is-active", active);
      S.el.wrap.classList.toggle("jf-in-home", home);
    }
    if (S.el.kind && S.el.kind.value !== S.homeKind) S.el.kind.value = S.homeKind;
    if (S.el.count) {
      if (S.loading) S.el.count.textContent = "检索中…";
      else if (S.mode === "home") S.el.count.textContent = "共 " + S.total + " 项";
      else S.el.count.textContent = active ? ("命中 " + S.total + " 部") : "";
    }
    if (S.el.mode) S.el.mode.checked = S.union;
    if (S.el.exclude) S.el.exclude.checked = S.exclude;
    if (S.el.dir) {
      S.el.dir.textContent = S.dir === "ASC" ? "↑" : "↓";
      S.el.dir.title = S.dir === "ASC" ? "升序（点击改降序）" : "降序（点击改升序）";
    }
    if (S.el.q && document.activeElement !== S.el.q && S.el.q.value !== S.q) S.el.q.value = S.q;
    if (S.el.sort && S.el.sort.value !== S.sort) S.el.sort.value = S.sort;
    if (S.el.clear) S.el.clear.disabled = !(n > 0 || !!S.q);
    saveState();
  }

  /* ------------------------------------------------- 筛选状态持久化 + 站内跳转 */

  /* 一次会话内的筛选状态，刷新/后退都不会丢 */
  function persistKey(m) { return "jf_state_" + (m || "scenes"); }

  function saveState() {
    try {
      var o = {
        sel: Array.from(S.selected.entries()).map(function (e) {
          return [e[0], Array.from(e[1])];
        }),
        union: S.union, exclude: S.exclude, q: S.q, sort: S.sort, dir: S.dir,
        homeKind: S.homeKind,
        exp: Array.from(S.expanded), expT: Array.from(S.expandedTags)
      };
      window.sessionStorage.setItem(persistKey(S.mode), JSON.stringify(o));
    } catch (e) { /* ignore */ }
  }

  function restoreState(m) {
    try {
      var raw = window.sessionStorage.getItem(persistKey(m));
      if (!raw) return false;
      var o = JSON.parse(raw);
      S.selected = new Map((o.sel || []).map(function (p) { return [p[0], new Set(p[1] || [])]; }));
      S.union = !!o.union;
      S.exclude = !!o.exclude;
      S.q = o.q || "";
      S.sort = o.sort || S.sort;
      S.dir = o.dir || S.dir;
      S.homeKind = o.homeKind === "group" || o.homeKind === "scene" ? o.homeKind : "all";
      S.expanded = new Set(o.exp || []);
      S.expandedTags = new Set(o.expT || []);
      return S.selected.size > 0 || !!S.q;
    } catch (e) { return false; }
  }

  function resetState() {
    S.selected.clear();
    S.expanded.clear();
    S.expandedTags.clear();
    S.q = "";
    S.exclude = false;
    S.union = S.cfg.union;
    S.homeKind = "all";
  }

  /* 站内跳转：走 History API 触发 React Router，避免整页重载（重载会丢筛选） */
  function goSpa(href) {
    try {
      window.history.pushState({}, "", href);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    } catch (e) {
      window.location.href = href;
    }
  }

  function cardHtml(s) {
    var shot = (s.paths && s.paths[0] && s.paths[0].screenshot) || "";
    if (!shot && s.id) shot = "/scene/" + s.id + "/screenshot";  /* 没生成缩略图时退回 Stash 的按需接口 */
    var file = (s.files && s.files[0]) || {};
    var dur = hms(file.duration);
    var rating = s.rating100 ? (s.rating100 / 20).toFixed(1) : "";
    var sub = [];
    if (s.studio && s.studio.name) sub.push(s.studio.name);
    if (s.date) sub.push(s.date);
    var img = shot
      ? '<img loading="lazy" decoding="async" src="' + esc(shot) + '" alt="">'
      : '<div class="jf-noimg">无封面</div>';
    return '<div class="jf-card">' +
      '<a class="jf-link" href="/scenes/' + esc(s.id) + '" data-jf-link="1">' +
      '<div class="jf-thumb">' + img +
      (dur ? '<span class="jf-dur">' + esc(dur) + "</span>" : "") +
      (rating ? '<span class="jf-rate">' + esc(rating) + "</span>" : "") +
      "</div>" +
      '<div class="jf-meta"><div class="jf-title" title="' + esc(s.title || "") + '">' +
      esc(s.title || "(无标题)") + "</div>" +
      (sub.length ? '<div class="jf-sub">' + esc(sub.join(" · ")) + "</div>" : "") +
      "</div></a></div>";
  }

  /* 首页卡片：合集封面 + 名称 + 片商 + 集数 */
  function groupCardHtml(g) {
    var img = g.front_image_path || ("/group/" + g.id + "/frontimage");
    var rating = g.rating100 ? (g.rating100 / 20).toFixed(1) : "";
    var sub = [];
    if (g.studio && g.studio.name) sub.push(g.studio.name);
    if (g.scene_count) sub.push(g.scene_count + " 集");
    if (g.sub_group_count) sub.push(g.sub_group_count + " 个子合集");
    return '<div class="jf-card jf-card-group">' +
      '<a class="jf-link" href="/groups/' + esc(g.id) + '" data-jf-link="1">' +
      '<div class="jf-thumb"><img loading="lazy" decoding="async" src="' + esc(img) + '" alt="">' +
      (rating ? '<span class="jf-rate">' + esc(rating) + "</span>" : "") +
      "</div>" +
      '<div class="jf-meta"><div class="jf-title" title="' + esc(g.name || "") + '">' +
      esc(g.name || "(未命名合集)") + "</div>" +
      (sub.length ? '<div class="jf-sub">' + esc(sub.join(" · ")) + "</div>" : "") +
      "</div></a></div>";
  }

  /* 首页卡片墙：合集卡片 + 不在任何合集里的散片卡片，按当前排序键混排 */
  function sortHomeItems(items) {
    var key = S.sort;
    if (key === "random") { items.sort(function () { return Math.random() - 0.5; }); return items; }
    var dir = S.dir === "ASC" ? 1 : -1;
    function val(it) {
      if (key === "rating") return (it.type === "group" ? it.g.rating100 : it.s.rating100) || 0;
      if (key === "name") return String(it.type === "group" ? (it.g.name || "") : (it.s.title || "")).toLowerCase();
      if (key === "date") return (it.type === "group" ? it.g.date : it.s.date) || "";
      if (key === "updated_at") return (it.type === "group" ? it.g.updated_at : it.s.updated_at) || "";
      return (it.type === "group" ? it.g.created_at : it.s.created_at) || "";
    }
    items.sort(function (a, b) {
      var x = val(a), y = val(b);
      if (x < y) return -1 * dir;
      if (x > y) return 1 * dir;
      return String(b.type).localeCompare(String(a.type));
    });
    return items;
  }

  function renderGrid() {
    if (!S.el.results) return;
    if (S.mode === "home") {
      var hhtml;
      if (S.homeItems.length) {
        hhtml = '<div class="jf-grid">' + S.homeItems.map(function (it) {
          return it.type === "group" ? groupCardHtml(it.g) : cardHtml(it.s);
        }).join("") + "</div>";
      } else {
        hhtml = S.loading ? "" : '<div class="jf-empty jf-none">' + (S.homeKind === "group"
          ? "没有命中的合集。"
          : S.homeKind === "scene"
            ? "没有命中的散片。"
            : "还没有合集或散片。合集里的短片会以合集卡片显示，不在合集里的短片单独显示。") + "</div>";
      }
      if (S.homeItems.length && S.homeItems.length < S.total) {
        hhtml += '<div class="jf-loadmore"><button type="button" class="jf-more-btn">' +
          (S.loading ? "加载中…" : "加载更多 (" + S.homeItems.length + "/" + S.total + ")") + "</button></div>";
      }
      S.el.results.innerHTML = hhtml;
      renderBarState();
      return;
    }
    var active = selectionCount() > 0;
    if (!active) {
      S.el.results.innerHTML = "";
      renderBarState();
      return;
    }
    var html = '<div class="jf-grid">' + S.scenes.map(cardHtml).join("") + "</div>";
    if (!S.scenes.length && !S.loading) {
      html = '<div class="jf-empty jf-none">没有命中的场景。勾上「并集」试试，或者检查标签是不是挂在了不同的父标签下。</div>';
    }
    if (S.scenes.length && S.scenes.length < S.total) {
      html += '<div class="jf-loadmore"><button type="button" class="jf-more-btn">' +
        (S.loading ? "加载中…" : "加载更多 (" + S.scenes.length + "/" + S.total + ")") + "</button></div>";
    }
    S.el.results.innerHTML = html;
    renderBarState();
  }

  function renderError(err) {
    var msg = (err && err.message) || String(err);
    /* 后端 panic 会以 "Internal system error. Error <...>" 的形式返回，那不是插件能修的，
       但要让人一眼看懂：这是 Stash 后端在报错，并且给出下一步怎么做。 */
    var isBackendPanic = /Internal system error|index out of range|runtime error/i.test(msg);
    console.error("[JavdbFacets] 查询失败", msg, { mode: S.mode, sort: S.sort, union: S.union, exclude: S.exclude, q: S.q, tags: Array.from(S.selected) });
    if (S.el.results) {
      S.el.results.innerHTML = '<div class="jf-empty jf-err">' + (isBackendPanic
        ? "Stash 后端报了内部错误（不是这条筛选写错）：<br><code>" + esc(msg) + "</code><br>" +
          "先点「清空」再重试一次；仍旧复现就把这条错误和操作步骤告诉我，Stash 的日志我这边能看。"
        : "查询失败：" + esc(msg)) + "</div>";
    }
  }

  /* ---------------------------------------------------------------- fetch */
  function loadScenes(reset) {
    var token = ++S.token;
    if (reset) { S.page = 1; S.scenes = []; }
    S.loading = true;
    if (S.el.results) {
      S.el.results.innerHTML = '<div class="jf-empty">检索中…</div>';
    }
    renderBarState();
    gql(Q_SCENES, {
      filter: findFilter("scene"),
      scene_filter: buildSceneFilter()
    }).then(function (d) {
      if (token !== S.token) return;
      var res = d.findScenes || { count: 0, scenes: [] };
      S.total = res.count || 0;
      S.scenes = reset ? (res.scenes || []) : S.scenes.concat(res.scenes || []);
      S.loading = false;
      renderGrid();
    }).catch(function (err) {
      if (token !== S.token) return;
      S.loading = false;
      S.total = 0;
      S.scenes = [];
      renderError(err);
      renderBarState();
    });
  }

  /* 首页：顶层合集 + 不属于任何合集的散片，两路并发后混合排序。
     首页是插件的自留地（自己的路由 + 自己的网格），所以这里支持只看合集 / 只看散片。 */
  function loadHome(reset) {
    var token = ++S.token;
    if (reset) { S.page = 1; S.homeItems = []; S.total = 0; }
    S.loading = true;
    if (S.el.results && !S.homeItems.length) {
      S.el.results.innerHTML = '<div class="jf-empty">读取中…</div>';
    }
    renderBarState();
    var wantGroup = S.homeKind !== "scene";
    var wantScene = S.homeKind !== "group";
    Promise.all([
      wantGroup ? gql(Q_GROUPS, {
        filter: findFilter("group"),
        group_filter: buildGroupFilter()
      }) : null,
      wantScene ? gql(Q_SCENES, {
        filter: findFilter("scene"),
        scene_filter: buildHomeSceneFilter()
      }) : null
    ]).then(function (r) {
      if (token !== S.token) return;
      var gr = (r[0] && r[0].findGroups) || { count: 0, groups: [] };
      var sr = (r[1] && r[1].findScenes) || { count: 0, scenes: [] };
      var batch = (gr.groups || []).map(function (g) { return { type: "group", g: g }; })
        .concat((sr.scenes || []).map(function (s) { return { type: "scene", s: s }; }));
      sortHomeItems(batch);
      S.homeItems = reset ? batch : S.homeItems.concat(batch);
      S.total = (gr.count || 0) + (sr.count || 0);
      S.loading = false;
      renderGrid();
    }).catch(function (err) {
      if (token !== S.token) return;
      S.loading = false;
      S.total = 0;
      S.homeItems = [];
      renderError(err);
      renderBarState();
    });
  }

  function reload() {
    if (S.mode === "home") { loadHome(true); return; }
    if (selectionCount() === 0 && !S.q) {
      S.scenes = []; S.total = 0;
      renderGrid();
      return;
    }
    loadScenes(true);
  }

  /* ------------------------------------------------------------------ dom */
  var SORTS = [
    { k: "created_at", label: "最新加入" },
    { k: "updated_at", label: "更新于" },
    { k: "date", label: "发布日期" },
    { k: "rating", label: "评分最高" },
    { k: "name", label: "名称" },
    { k: "random", label: "随机" }
  ];

  /* 短片与合集的排序键并不一致：只有 name→title 需要映射（rating 两边都叫 rating；rating100 是非法 sort） */
  function sortKeyFor(kind) {
    if (kind !== "scene") return S.sort;
    if (S.sort === "name") return "title";
    return S.sort;
  }

  /* FindFilterType：page/per_page/sort/direction + q（q 是 Stash 的全文搜索，覆盖标题、别名、文件名/路径） */
  function findFilter(kind) {
    var f = { page: S.page, per_page: S.pageSize, sort: sortKeyFor(kind), direction: S.dir };
    if (S.q) f.q = S.q;
    return f;
  }

  /* ------------------------------------------------------------------ 自动打标签
     规则写法（插件设置里的「路径→标签规则」，多条用 ; 分隔）：
       Y:\video\1_anime         => 动画            ← 普通子串（不区分大小写，匹配完整路径）
       /\\d{4}_\\d{2}_\\d{2}/   => 日期片          ← /.../ 之间是正则
       Y:\video\3_short         => 短视频 @类别    ← @ 后面是新标签要挂的父标签
     每次跑都是「只加不减」的合并，可以反复执行；扫描不会动标签，刮削按合并策略也不会删。 */
  function parseRules() {
    var spec = String(S.cfg.rules || "").trim();
    if (!spec) return [];
    var out = [];
    spec.split(/[;；\n]+/).forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === "#") return;
      var m = line.split(/=>|->|＝>/);
      if (m.length < 2) return;
      var pat = m[0].trim();
      var target = m.slice(1).join("=>").trim();
      if (!pat || !target) return;
      var parent = "";
      var at = target.indexOf("@");
      if (at >= 0) { parent = target.slice(at + 1).trim(); target = target.slice(0, at).trim(); }
      if (!target) return;
      var re;
      if (/^\/.*\/[a-z]*$/.test(pat)) {
        var body = pat.slice(1, pat.lastIndexOf("/"));
        var flags = pat.slice(pat.lastIndexOf("/") + 1) || "i";
        try { re = new RegExp(body, flags); } catch (e) { return; }
      } else {
        var needle = pat.toLowerCase();
        re = { test: function (s) { return s.toLowerCase().indexOf(needle) >= 0; } };
      }
      out.push({ re: re, tag: target, parent: parent });
    });
    return out;
  }

  function tagMsg(text) {
    if (S.el.tagmsg) S.el.tagmsg.textContent = text || "";
  }

  /* 跑一次：读全库路径 → 规则匹配 → 缺的标签补上去（保留原有标签，可重复跑） */
  function runAutoTag(manual) {
    var rules = parseRules();
    if (!rules.length) {
      if (manual) tagMsg("先在插件设置里填「路径→标签」规则");
      return Promise.resolve();
    }
    if (S.tagging) return Promise.resolve();
    S.tagging = true;
    if (S.el.tag) { S.el.tag.disabled = true; S.el.tag.textContent = "补标签中…"; }
    tagMsg("读取场景…");

    return gql(Q_SCAN, { filter: { page: 1, per_page: -1 } }).then(function (d) {
      var scenes = (d.findScenes && d.findScenes.scenes) || [];
      var need = {};        /* tagName -> { parent, sceneIds: [] } */
      var plan = [];        /* { id, add: [tagName] } */
      scenes.forEach(function (s) {
        var path = ((s.files || [])[0] || {}).path || "";
        if (!path) return;
        var add = [];
        rules.forEach(function (r) {
          if (!r.re.test(path)) return;
          if (add.indexOf(r.tag) < 0) add.push(r.tag);
          if (!need[r.tag]) need[r.tag] = { parent: r.parent, name: r.tag };
        });
        if (add.length) plan.push({ id: s.id, add: add, have: (s.tags || []).map(function (t) { return String(t.id); }) });
      });
      if (!plan.length) { tagMsg("没有场景命中规则"); return; }

      tagMsg("同步标签…");
      return gql('query { findTags(filter: { per_page: -1 }) { tags { id name parents { id } } } }').then(function (t) {
        var byName = {}, byId = {};
        (t.findTags.tags || []).forEach(function (x) {
          byName[String(x.name).toLowerCase()] = String(x.id);
          byId[String(x.id)] = x;
        });
        var names = Object.keys(need);
        var queue = Promise.resolve();
        names.forEach(function (n) {
          if (byName[n.toLowerCase()]) { need[n].id = byName[n.toLowerCase()]; return; }
          queue = queue.then(function () {
            var pname = need[n].parent;
            var parentId = pname ? (byName[pname.toLowerCase()] || null) : null;
            return gql(M_TAG_CREATE, { name: n, parents: parentId ? [parentId] : [] }).then(function (r) {
              var created = r.tagCreate;
              byName[n.toLowerCase()] = String(created.id);
              need[n].id = String(created.id);
              need[n].created = true;
            }).catch(function () { need[n].id = null; });
          });
        });

        return queue.then(function () {
          var createdCount = names.filter(function (n) { return need[n].created; }).length;
          var jobs = [];
          plan.forEach(function (p) {
            var addIds = p.add.map(function (n) { return need[n].id; }).filter(Boolean);
            var fresh = addIds.filter(function (id) { return p.have.indexOf(id) < 0; });
            if (!fresh.length) return;
            jobs.push({ id: p.id, tags: p.have.concat(fresh) });
          });
          if (!jobs.length) {
            tagMsg("已是最新（新建标签 " + createdCount + " 个，无需补充）");
            return;
          }
          var done = 0;
          tagMsg("写入 0/" + jobs.length + "…");
          var chain = Promise.resolve();
          jobs.forEach(function (j) {
            chain = chain.then(function () {
              return gql(M_SCENE_TAGS, { id: j.id, tags: j.tags }).then(function () {
                done++;
                tagMsg("写入 " + done + "/" + jobs.length + "…");
              }).catch(function () { done++; });
            });
          });
          return chain.then(function () {
            tagMsg("完成：命中 " + plan.length + " 部，补充 " + done + " 部，新建标签 " + createdCount + " 个");
            if (S.mode) reload();
          });
        });
      });
    }).catch(function (e) {
      tagMsg("失败：" + (e && e.message ? e.message : e));
    }).then(function () {
      S.tagging = false;
      if (S.el.tag) { S.el.tag.disabled = false; S.el.tag.textContent = "补标签"; }
    });
  }

  function buildWrap() {
    var wrap = document.createElement("div");
    wrap.className = "jf-wrap";
    wrap.innerHTML =
      '<div class="jf-bar">' +
      '  <div class="jf-rows"></div>' +
      '  <div class="jf-actions">' +
      '    <select class="jf-kind" title="首页显示范围">' +
      '      <option value="all">合集+散片</option>' +
      '      <option value="group">只看合集</option>' +
      '      <option value="scene">只看散片</option>' +
      "    </select>" +
      '    <input type="search" class="jf-q" placeholder="搜索 标题 / 别名 / 文件名" autocomplete="off">' +
      '    <span class="jf-count"></span>' +
      '    <label class="jf-switch" title="不勾=交集：选中的标签必须同时具备；勾上=并集：命中任意一个即可">' +
      '      <input type="checkbox" class="jf-mode-cb"><span>并集</span></label>' +
      '    <label class="jf-switch" title="勾上=补集：排除选中的标签（不显示带这些标签的条目）">' +
      '      <input type="checkbox" class="jf-exclude-cb"><span>补集</span></label>' +
      '    <span class="jf-sort-group">' +
      '      <select class="jf-sort">' + SORTS.map(function (o) {
        return '<option value="' + o.k + '">' + o.label + "</option>";
      }).join("") + "</select>" +
      '      <button type="button" class="jf-dir" title="切换升序/降序">↓</button>' +
      "    </span>" +
      '    <button type="button" class="jf-tag" title="按「路径→标签」规则补齐标签（只加不减，可反复执行）">补标签</button>' +
      '    <span class="jf-tagmsg"></span>' +
      '    <button type="button" class="jf-clear" disabled>清空</button>' +
      "  </div>" +
      "</div>" +
      '<div class="jf-results"></div>';
    return wrap;
  }

  function mount() {
    if (S.mounted) return;
    var list = host();
    if (!list) {
      /* 锚点没了（多半是 Stash 前端改版）：不注入、不报错，整站照常用，
         提示一句就够——首页 /jfhome 是插件自留地，不受这里影响。 */
      if (S.mode === "scenes" && !mount.warned) {
        mount.warned = true;
        console.warn("[JavdbFacets] 短片页的容器 .filtered-list-toolbar 没找到，筛选条未注入。" +
          "首页 /jfhome 仍可正常使用；如需修复请打开 /jfhome?jf_check=1 查看断点。");
      }
      return;
    }
    var wrap = buildWrap();
    list.insertBefore(wrap, list.firstChild);
    S.el.wrap = wrap;
    S.el.rows = wrap.querySelector(".jf-rows");
    S.el.results = wrap.querySelector(".jf-results");
    S.el.count = wrap.querySelector(".jf-count");
    S.el.clear = wrap.querySelector(".jf-clear");
    S.el.mode = wrap.querySelector(".jf-mode-cb");
    S.el.exclude = wrap.querySelector(".jf-exclude-cb");
    S.el.sort = wrap.querySelector(".jf-sort");
    S.el.dir = wrap.querySelector(".jf-dir");
    S.el.q = wrap.querySelector(".jf-q");
    S.el.kind = wrap.querySelector(".jf-kind");
    S.el.tag = wrap.querySelector(".jf-tag");
    S.el.tagmsg = wrap.querySelector(".jf-tagmsg");

    wrap.addEventListener("click", function (e) {
      /* 卡片走站内路由，这样浏览器「后退」能原样回到当前筛选结果 */
      var link = e.target.closest ? e.target.closest("a.jf-link") : null;
      if (link && wrap.contains(link)) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        var href = link.getAttribute("href");
        if (!href || href.charAt(0) !== "/") return;
        e.preventDefault();
        goSpa(href);
        return;
      }
      var caret = e.target.closest(".jf-caret");
      if (caret && wrap.contains(caret)) {
        var tg = caret.getAttribute("data-toggle") || "";
        if (tg) {
          if (S.expandedTags.has(tg)) S.expandedTags.delete(tg); else S.expandedTags.add(tg);
          renderRows();
        }
        return;
      }
      var chip = e.target.closest(".jf-chip");
      if (chip && wrap.contains(chip)) {
        var fid = chip.getAttribute("data-facet");
        if (chip.hasAttribute("data-more")) {
          if (S.expanded.has(fid)) S.expanded.delete(fid); else S.expanded.add(fid);
          renderRows();
          return;
        }
        var tid = chip.getAttribute("data-tag") || "";
        if (!tid) clearFacet(fid); else toggleChip(fid, tid);
        renderRows();
        reload();
        return;
      }
      if (e.target.closest(".jf-clear")) {
        clearAll();
        renderRows();
        reload();
        return;
      }
      if (e.target.closest(".jf-tag")) {
        runAutoTag(true);
        return;
      }
      if (e.target.closest(".jf-more-btn")) {
        if (S.loading) return;
        S.page += 1;
        if (S.mode === "home") loadHome(false); else loadScenes(false);
        return;
      }
    });

    if (S.el.mode) {
      S.el.mode.addEventListener("change", function () {
        S.union = S.el.mode.checked;
        reload();
      });
    }
    if (S.el.exclude) {
      S.el.exclude.addEventListener("change", function () {
        S.exclude = S.el.exclude.checked;
        reload();
      });
    }
    if (S.el.dir) {
      S.el.dir.addEventListener("click", function () {
        S.dir = S.dir === "ASC" ? "DESC" : "ASC";
        renderBarState();
        reload();
      });
    }
    if (S.el.q) {
      var timer = null;
      S.el.q.addEventListener("input", function () {
        if (timer) clearTimeout(timer);
        /* 输入停顿 350ms 后再查，避免每敲一个字打一次接口 */
        timer = setTimeout(function () {
          var v = S.el.q.value.trim();
          if (v === S.q) return;
          S.q = v;
          renderBarState();
          reload();
        }, 350);
      });
      S.el.q.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); }
      });
    }
    if (S.el.sort) {
      S.el.sort.addEventListener("change", function () {
        S.sort = S.el.sort.value;
        reload();
      });
    }
    if (S.el.kind) {
      S.el.kind.addEventListener("change", function () {
        S.homeKind = S.el.kind.value;
        saveState();
        reload();
      });
    }

    S.mounted = true;
    renderRows();
    renderBarState();
  }

  function unmount() {
    if (!S.mounted) return;
    if (S.io) { try { S.io.disconnect(); } catch (e) {} S.io = null; }
    if (S.el.wrap && S.el.wrap.parentNode) S.el.wrap.parentNode.removeChild(S.el.wrap);
    var list = host();
    if (list) list.classList.remove("jf-active");
    S.el = {};
    S.mounted = false;
  }

  /* ---------------------------------------------------------------- route */
  var booted = false;
  function sync() {
    var m = currentMode();
    if (!m) { unmount(); S.mode = null; return; }
    var switched = S.mode !== m;
    if (switched) {
      unmount();
      S.mode = m;
      /* 换页时先看这次会话有没有存过状态，有就恢复，没有才清空 */
      if (!restoreState(m)) resetState();
      S.scenes = []; S.groups = []; S.homeItems = []; S.total = 0;
    }
    var tryMount = function () {
      if (S.el.wrap && document.body.contains(S.el.wrap)) { S.mounted = true; return true; }
      S.mounted = false;   /* 节点被 React 重渲染冲掉了，重新挂 */
      S.el = {};
      mount();
      return S.mounted;
    };
    if (!tryMount()) { dbg("host", 0); return; }
    dbg("host", 1);
    dbg("mode", m);
    if (!booted) {
      booted = true;
      /* 整页刷新后把上次的筛选捞回来 */
      restoreState(S.mode);
      loadConfig().then(function () { return loadFacets(); }).then(function () {
        dbg("facets", S.facets.length);
        renderRows();
        renderBarState();
        if (S.mode === "home") reload();
        else if (S.selected.size > 0 || S.q) reload();
        else renderGrid();
        /* 选了「打开时自动补标签」的话，十分钟内只跑一次，避免每次切页都扫全库 */
        if (S.cfg.autoTag) {
          var last = Number(localStorage.getItem("jf_autotag_at") || 0);
          if (Date.now() - last > 600000) {
            localStorage.setItem("jf_autotag_at", String(Date.now()));
            runAutoTag(false);
          }
        }
      }).catch(function (e) { dbg("err", String(e && e.message || e)); console.warn("[JavdbFacets]", e); });
      return;
    }
    if (switched) {
      renderRows();
      renderBarState();
      if (m === "home") reload();
      else if (S.selected.size > 0 || S.q) reload();
      else renderGrid();
    }
  }

  /* 把「首页」做成默认落地页：直接打开根路径时替换成 /jfhome（用 replaceState，不留多余历史条目） */
  function ensureLanding() {
    var p = window.location.pathname;
    /* 只有打开根路径（Stash 默认落地页）时跳到首页；直接访问 /scenes 等地址不劫持 */
    if (p !== "/" && p !== "") return;
    try {
      window.sessionStorage.setItem("jf_landedHome", "1");
      window.history.replaceState({}, "", HOME_PATH);
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------ 升级兼容自检
     目的：Stash 升级后如果不正常，不用猜——打开 /jfhome?jf_check=1 就能看到
     是哪一条外部依赖断了（插件 API / 导航组件 / 页面锚点 / GraphQL 字段）。 */
  var Q_VERSION = 'query { version { version hash } }';
  var CHECK_SEEN_KEY = "jf_lastVersion";

  function syncChecks() {
    var PA = window.PluginApi || {};
    var libs = PA.libraries || {};
    return [
      ["window.PluginApi", !!window.PluginApi, "插件 API 没了：整个插件不会启动"],
      ["PluginApi.React", !!PA.React, "取不到 React"],
      ["PluginApi.register.route", !!(PA.register && PA.register.route), "自定义路由注册失效，/jfhome 打不开"],
      ["PluginApi.patch.instead", !!(PA.patch && PA.patch.instead), "无法插入「首页」导航项"],
      ["PluginApi.Event", !!(PA.Event && PA.Event.addEventListener), "路由事件监听失效，切页不再自动同步"],
      ["libraries.Bootstrap", !!libs.Bootstrap, "导航项结构与样式依赖缺失"],
      ["libraries.ReactRouterDOM", !!libs.ReactRouterDOM, "导航项链接依赖缺失"],
      ["libraries.ReactFontAwesome", !!libs.ReactFontAwesome, "导航图标缺失（不影响功能）"],
      ["libraries.FontAwesomeSolid", !!libs.FontAwesomeSolid, "导航图标缺失（不影响功能）"],
      ["导航项「首页」已插入", !!document.querySelector('a[href="' + HOME_PATH + '"]'), "导航项没插上；直接访问 /jfhome 仍然可用"],
      ["短片页容器（.filtered-list-toolbar / .filtered-list）",
        !!document.querySelector(".filtered-list-toolbar") || !!document.querySelector(".filtered-list"),
        "缺失=短片页不再注入筛选条；首页 /jfhome 不受影响"]
    ];
  }

  function runCompatCheck() {
    var onScenes = /^\/scenes/.test(window.location.pathname);
    var rows = syncChecks().map(function (r) {
      /* 首页专属判定：不在短片页时这两项没有意义，标成「不适用」而不是失败 */
      if (!r[1] && r[0].indexOf("短片页") === 0 && !onScenes) return [r[0], null, "当前在 /jfhome，不适用"];
      return r;
    });
    var out = rows.map(function (r) {
      return { 项目: r[0], 结果: r[1] === null ? "不适用" : (r[1] ? "通过" : "失败"), 说明: r[1] ? "" : r[2] };
    });
    var panel = document.createElement("div");
    panel.className = "jf-check";
    function paint(extra) {
      var all = rows.concat(extra || []);
      var bad = all.filter(function (r) { return r[1] === false; }).length;
      panel.innerHTML =
        '<div class="jf-check-head"><b>JavdbFacets 兼容自检</b>' +
        '<button type="button" class="jf-check-x">关闭</button></div>' +
        '<div class="jf-check-sum">' + (bad ? bad + " 项没通过" : "可用依赖全部正常") + "</div>" +
        "<ul>" + all.map(function (r) {
          var cls = r[1] === null ? "na" : (r[1] ? "ok" : "bad");
          var sym = r[1] === null ? "·" : (r[1] ? "✓" : "✗");
          return '<li class="' + cls + '"><span>' + sym + "</span> " + esc(r[0]) +
            (r[1] === true ? "" : '<em>' + esc(r[2] || "") + "</em>") + "</li>";
        }).join("") + "</ul>" +
        '<div class="jf-check-foot">Stash 升级后出现异常，先看这一页：✗ 的那一行就是断掉的外部依赖。</div>';
    }
    paint();
    document.body.appendChild(panel);
    panel.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest(".jf-check-x")) panel.parentNode.removeChild(panel);
    });
    try { console.table(out); } catch (e) {}

    /* 异步补三条 GraphQL 探测：字段被改名/移除时这里会直接标红 */
    var probes = [
      ["GraphQL findScenes", gql(Q_SCENES, { filter: { page: 1, per_page: 1, sort: "created_at", direction: "DESC" }, scene_filter: null })],
      ["GraphQL findGroups(合集字段)", gql(Q_GROUPS, { filter: { page: 1, per_page: 1 }, group_filter: null })],
      ["GraphQL findTags(层级字段)", gql(Q_TAGS)]
    ];
    var extra = [];
    Promise.all(probes.map(function (p) {
      return p[1].then(function () { return [p[0], true, ""]; })
        .catch(function (e) { return [p[0], false, String((e && e.message) || e).slice(0, 160)]; });
    })).then(function (res) {
      paint(res);
    });
  }

  /* 版本号变了就在角落提示一次，点一下就跑自检 */
  function versionNotice() {
    gql(Q_VERSION).then(function (d) {
      var v = d && d.version && d.version.version;
      if (!v) return;
      var last = null;
      try { last = localStorage.getItem(CHECK_SEEN_KEY); } catch (e) {}
      try { localStorage.setItem(CHECK_SEEN_KEY, v); } catch (e) {}
      if (!last || last === v) return;
      var tip = document.createElement("div");
      tip.className = "jf-tip";
      tip.innerHTML = "Stash 已从 <b>" + esc(last) + "</b> 更新到 <b>" + esc(v) + "</b>，" +
        '<button type="button" class="jf-tip-btn">运行插件自检</button>' +
        '<button type="button" class="jf-tip-x">知道了</button>';
      document.body.appendChild(tip);
      tip.addEventListener("click", function (e) {
        if (e.target.closest(".jf-tip-btn")) { runCompatCheck(); tip.parentNode.removeChild(tip); return; }
        if (e.target.closest(".jf-tip-x")) tip.parentNode.removeChild(tip);
      });
    }).catch(function () { /* 老版本没有 version 查询就跳过 */ });
  }

  /* 注册 /jfhome 路由 + 在顶部导航加「首页」 */
  function registerUi() {
    var PA = window.PluginApi;
    if (!PA || PA.__jfUiRegistered) return;
    var R = PA.React;
    var libs = PA.libraries || {};

    var RouteComp = function () {
      return R.createElement("div", { className: "jf-home-root" });
    };
    try { PA.register.route(HOME_PATH, RouteComp); } catch (e) { console.warn("[JavdbFacets] route", e); }

    try {
      var Bootstrap = libs.Bootstrap, RRD = libs.ReactRouterDOM, RFA = libs.ReactFontAwesome;
      var FAS = libs.FontAwesomeSolid;
      if (!Bootstrap || !RRD || !RFA || !FAS || !PA.patch) return;
      var homeIcon = FAS.faHome || FAS.faHouse || fasFallback(FAS);
      var navItem = R.createElement(
        Bootstrap.Nav.Link,
        { key: "jf-home", eventKey: HOME_PATH, as: "div", className: "col-4 col-sm-3 col-md-2 col-lg-auto" },
        R.createElement(RRD.NavLink,
          {
            to: HOME_PATH,
            exact: true,
            activeClassName: "active",
            className: "minimal p-4 p-xl-2 d-flex d-xl-inline-block flex-column justify-content-between align-items-center btn btn-primary"
          },
          R.createElement(RFA.FontAwesomeIcon, { icon: homeIcon, className: "nav-menu-icon d-block d-xl-inline mb-2 mb-xl-0" }),
          R.createElement("span", null, "首页")));
      var Nav = Bootstrap.Nav;
      PA.patch.instead("MainNavBar.MenuItems", function (props) {
        var kids = R.Children.toArray(props && props.children);
        return R.createElement(Nav, null, [navItem].concat(kids));
      });
      PA.__jfUiRegistered = true;
    } catch (e) { console.warn("[JavdbFacets] nav", e); }
  }

  function fasFallback(FAS) {
    var keys = Object.keys(FAS || {});
    for (var i = 0; i < keys.length; i++) {
      if (/^fa(House|Home|DoorOpen)$/.test(keys[i])) return FAS[keys[i]];
    }
    return FAS && FAS.faFilm;
  }

  try { registerUi(); } catch (e) { /* ignore */ }

  /* 升级后自检：版本变了自动提示；也可以手动打开 /jfhome?jf_check=1 */
  try { setTimeout(versionNotice, 4000); } catch (e) { /* ignore */ }
  try {
    if (/[?&]jf_check=1/.test(window.location.search)) setTimeout(runCompatCheck, 2500);
  } catch (e) { /* ignore */ }

  try {
    if (window.PluginApi && window.PluginApi.Event && window.PluginApi.Event.addEventListener) {
      window.PluginApi.Event.addEventListener("stash:location", function () {
        ensureLanding();
        setTimeout(sync, 30);
        setTimeout(sync, 400);
      });
    }
  } catch (e) { /* ignore */ }

  var lastPath = "";
  setInterval(function () {
    var p = window.location.pathname;
    if (p !== lastPath) {
      lastPath = p;
      ensureLanding();
      setTimeout(sync, 30); setTimeout(sync, 400);
    } else if (currentMode() && !S.mounted) { sync(); }
  }, 700);

  setTimeout(ensureLanding, 200);
  sync();
})();