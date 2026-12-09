# JavDB Facets

给 Stash 加一条 JavDB 风格的标签筛选条，并新增一个「首页」——合集与散片混排。

## 它做了什么

- **首页**（导航栏最前，`/jfhome`，打开根路径自动落地）
  - 顶层合集显示为卡片（封面 / 名称 / 片商 · 集数），点进 `/groups/{id}`。
  - **不属于任何合集的散片**单独显示为短片卡片，点进 `/scenes/{id}`。
  - 已经在合集里的短片不会在首页重复出现——它只以所属合集的身份出现。
- **短片页**（`/scenes`）顶部插入同一条筛选条，选了标签或输入搜索词才接管列表，清空就还原原生网格。
- 两个页面共用同一套标签树、同一套搜索与排序。

## 筛选条怎么用

上行（筛选）：

- **一行 = 一个顶层父标签**（没有父标签、且有子标签的标签）。
- **chip = 它的直接子标签**；子标签还有下级的，chip 右侧有 `+` 可以内联展开，左侧有竖线表示层级深度（层级不限）。
- 选中父标签会连带命中挂在它整棵子树上的条目（`depth:-1`）。
- 行首的「全部」= 清掉这一行的选择。

下行（操作，从左到右）：

| 控件 | 作用 |
| --- | --- |
| 搜索框 | Stash 的全文搜索（`FindFilterType.q`），同时覆盖标题、别名、文件名/路径。停顿 350ms 后查询。 |
| 计数 | 短片页「命中 N 部」；首页「共 N 项」（合集 + 散片）。 |
| 并集 | 默认不勾 = **交集**（选中的标签必须同时具备）；勾上 = **并集**（命中任意一个）。 |
| 补集 | 勾上 = **排除**（不显示带这些标签的条目，`CriterionModifier.EXCLUDES`）。 |
| 排序依据 | 最新加入 / 更新于 / 发布日期 / 评分最高 / 名称 / 随机。 |
| ↑ ↓ | 切换升序 / 降序。 |
| 清空 | 清掉所有标签选择与搜索词，回到原生列表。 |

## 设置（设置 → 插件 → JavDB Facets）

| 键 | 说明 |
| --- | --- |
| `c_rows` | 行顺序与显示名，分号分隔，形如 `服装:服裝;体型:體型`。没列出的父标签按名字排在后面。 |
| `c_union` | 默认是否勾「并集」（true = OR，false = 交集，默认 false）。 |
| `c_maxChips` | 每行最多显示多少个 chip，超出折进「更多」。默认 14。 |
| `c_pageSize` | 每次加载多少张卡片。默认 36。 |
| `c_descendants` | 选父标签时是否包含子孙标签（对应 `depth:-1`）。默认 true。 |
| `c_excludeParents` | 逗号分隔的父标签名，这些不生成行。 |
| `c_rules` | 「路径 → 标签」规则，见下一节。 |
| `c_autoTag` | true = 每次打开首页/短片页自动补标签（十分钟内只跑一次）。默认 false，只手动点按钮。 |

## 按路径自动打标签

筛选条右侧的 **补标签** 按钮会按 `c_rules` 的规则给短片补标签，只加不减、可反复执行。

规则写法（分号分隔，中文分号也行）：

```
1_anime=>动画@类别;3_short=>短视频@类别;/\\d{4}-\\d{2}-\\d{2}/=>日期片
```

- 左边是**路径片段**，普通字符串按不区分大小写的子串匹配整条路径；写成 `/正则/` 则按正则（可带 `i` 等标志）。
- 右边是**标签名**；`@父标签名` 可选，规则要新建标签时会挂到这个父标签下（父标签必须已存在）。
- 命中后只补缺的那几个标签，已有的标签原样保留。

**为什么重新扫描不会丢**：Stash 的扫描只处理文件和路径（`ScanMetadataOptions` 里只有封面/预览/雪碧图/phashes/缩略图开关，没有任何标签字段），扫描全程不碰标签表。实测：补齐 14 部「动画」后完整跑一次扫描，仍是 14 部。

**刮削（识别）会不会覆盖**：Stash 对每个字段有独立策略 `IdentifyFieldOptions.strategy`（`IGNORE` / `MERGE` / `OVERWRITE`）。标签保持 `MERGE`（默认，追加到已有标签）就不会被删；只有选了 `OVERWRITE` 才会把标签整体替换成刮削源的。真被覆盖了也不怕——再点一次 **补标签** 就补回来。

> 注意：Stash v0.32 自带的「任务 → 自动标签」（`metadataAutoTag`）在这个版本实测跑完是 0 效果（任务 FINISHED 但一部都没打上，标签名和别名都不会去匹配路径），所以走的是插件这套规则。

## 怎么加新分类

1. 标签页新建一个父标签，例如「场景」。
2. 新建子标签，把「场景」设为它的父标签。
3. 回首页硬刷新（Ctrl+Shift+R），「场景」就自动成了一行，不需要改代码。

三级同理：让「学校泳装」的父标签是「泳装」、「泳装」的父标签是「服装」，它就会作为「服装 → 泳装」下的第二级缩进显示。

## 标签页默认排序

用 Stash 自带的「默认筛选」实现，不靠插件：

`configuration.ui.defaultFilters.tags = { find_filter: { sort: "updated_at", direction: "DESC" }, object_filter: {}, ui_options: {} }`

- 键是**视图名小写**（`tags` / `scenes` / `groups`…），不是 `FilterMode` 枚举名（`TAGS`）。写错键名不会报错，只是静默不生效。
- 值必须是**对象**，不能是 JSON 字符串——字符串会让前端 `configureFromSavedFilter` 解构失败并静默忽略。
- 也可以在 UI 里手动设置：标签页调好排序 → 保存筛选 → 该筛选的「设为默认」。

## 实现备注

- 走 Stash 的插件 UI 注入（`ui.javascript` / `ui.css`），通过 `PluginApi.register.route` 注册首页路由、`PluginApi.patch.instead("MainNavBar.MenuItems")` 插导航项。
- 「顶层合集」用 `GroupFilterType.containing_group_count = 0` 服务端过滤；「散片」用 `SceneFilterType.groups = IS_NULL`（`EXCLUDES []` 在 0.32 里不过滤，别用）。
- 标签条件只有**一个** `HierarchicalMultiCriterionInput`，所以「行内 OR + 行间 AND」无法表达，只能做全局交集/并集/补集。
- `CriterionModifier` 没有 `EXCLUDES_ALL`，补集只能用 `EXCLUDES`。
- 短片与合集的排序键名不同：短片 `rating`→`rating100`、`name`→`title`。
- 插件只在「补标签」时写库（`sceneUpdate` 补 `tag_ids`、必要时 `tagCreate`），其余全是只读查询。

## 升级 Stash 之后

插件本体是 `plugins/JavdbFacets/` 下的四个文件，Stash 升级（替换 `stash-win.exe`）**不会动它**，也不会动 `config.yml` 里的 `JavdbFacets:` 段、`metadata.db` 和硬盘上的文件名。会变的是它依赖的外部契约，一共 7 条：

| 契约 | 断了会怎样 |
| --- | --- |
| `window.PluginApi`（React / Bootstrap / ReactRouterDOM / ReactFontAwesome） | 插件整个不启动 |
| `PluginApi.patch.instead()` + 组件名 `MainNavBar.MenuItems` | 只丢「首页」导航项，直接访问 `/jfhome` 仍可用 |
| DOM `.filtered-list-toolbar` | 只丢短片页的筛选条，首页不受影响 |
| `.jf-home-root` | 插件路由页渲染不出来 |
| `Group.scene_count` / `sub_group_count` | 合集卡片信息不全 |
| `Tag.parents` / `tagCreate(parent_ids:)` | 高层级标签与补标签新建挂父级失效 |
| `pushState` + `popstate` | 点卡片退回整页重载 |

**升级后自查**：打开 `http://127.0.0.1:9999/jfhome?jf_check=1`，弹出的面板会逐条打勾/打叉，`✗` 的那一行就是断掉的地方；`·` 表示当前页面不适用。版本号变了的话，页面左下角也会自动弹一次「运行插件自检」的提示（用 `localStorage.jf_lastVersion` 对比）。

首页是插件的独立页面（自己的路由 + 自己的网格 + 自己的翻页），所以短片页那条锚点断了也不影响你继续用：`/jfhome` 里支持合集+散片混排、只看合集、只看散片、搜索、排序、补标签。

