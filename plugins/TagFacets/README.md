# Tag Facets

给 Stash 加一条**多行层级标签筛选条**，并把「首页」变成一个合集与条目混排的网格。

## 它做了什么

- 读取标签树，把「有子标签的顶层标签」各变成一行 facet：
  行的左边是父标签名，右边依次是「全部」和它的子标签。
- 子标签还能继续有子标签：带 `+` 的 chip 点开就在行内缩进展开下一级，层级不限。
- **选中父标签 = 选中整棵子树**（查询用 `depth:-1`），不用把每个子级都点一遍。
- 多选时可在页面上切换 **并集 / 补集** 两种语义。
- 每行先显示前若干个 chip，其余折叠到「更多 +N」。
- 结果墙支持排序、按标题/文件名搜索、加载更多；卡片点击走站内跳转，浏览器后退能回原筛选状态。
- 顶部导航新增「首页」：合集与条目混排在同一个网格里，可切换「合集+条目 / 只看合集 / 只看条目」。
- 「补标签」按钮：按 `路径 → 标签` 规则扫库补标签，只加不删，可反复运行。

## 安装

1. 设置 → 插件 → 可用插件 → 添加源，粘贴仓库的 `index.yml` 地址
2. 列表中出现 **Tag Facets** → 安装
3. 设置 → 插件 里确认已启用，刷新页面

也可以直接把本目录复制进 Stash 的 `plugins/TagFacets/`，重启或点「重新加载插件」。

## 设置

| 设置 | 作用 |
| --- | --- |
| 行的顺序与显示名 | `父标签名:显示名;…`，未列出的按名字排在最后 |
| 默认用并集 | 多选的默认语义：交集 or 并集 |
| 排除的父标签 | 这些父标签不生成 facet 行 |
| 每行最多显示 | 超过就折叠到「更多 +N」 |
| 每页数量 | 结果墙每批加载多少条 |
| 选父标签包含子标签 | `depth:-1` 还是 `depth:0` |
| 路径→标签规则 | `路径片段=>标签名[@父标签]`，支持 `/正则/` |
| 打开页面时自动补标签 | 每次进页面静默补一次（十分钟限一次），默认关 |

## 升级 Stash 之后

插件是本地目录，Stash 升级不会动它，也不会动 `config.yml` 里的 `TagFacets:` 段、数据库和硬盘文件名。会变的是它依赖的外部契约：

| 契约 | 断了会怎样 |
| --- | --- |
| `window.PluginApi`（React / Bootstrap / ReactRouterDOM / ReactFontAwesome） | 插件整个不启动 |
| `PluginApi.patch.instead` + 组件名 `MainNavBar.MenuItems` | 只丢「首页」导航项，路由仍可直达 |
| DOM `.filtered-list-toolbar` | 只丢列表页的筛选条，首页不受影响 |
| `.jf-home-root` | 插件路由页渲染不出来 |
| `Group.scene_count` / `sub_group_count` | 合集卡片信息不全 |
| `Tag.parents` / `tagCreate(parent_ids:)` | 层级标签、补标签挂父级失效 |
| `pushState` + `popstate` | 点卡片退回整页重载 |

自查：打开 `/jfhome?jf_check=1`，面板会逐条打勾，`✗` 就是断掉的那条。

## 实现备注

- 走插件 UI 注入（`ui.javascript` / `ui.css`）；自定义路由用 `PluginApi.register.route`，导航项用 `PluginApi.patch.instead`。
- 顶层合集用 `GroupFilterType.containing_group_count = 0`；没有合集的条目用 `SceneFilterType.groups = IS_NULL`。
- 标签条件只有一个 `HierarchicalMultiCriterionInput`，所以做不了「行内 OR + 行间 AND」，只提供全局交集/并集/补集。
- 只有「补标签」会写库（`sceneUpdate` 补 `tag_ids`、必要时 `tagCreate`），其余全是只读查询。
