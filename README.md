# JavDB Facets —— Stash 插件

把 Stash 的「短片」页变成 JavDB 那种**多行标签筛选条**：有子标签的顶层标签自动变成一行 facet，支持行内多选、并集/补集、搜索、排序，外加一个跟 JavDB 结构相近的**首页**（合集 + 散片混排网格）。

```
服装   全部  [比基尼] [和服] [竞技泳装] [女仆装] [水手服] [死库水] [体操服] [眼镜] [泳装 +] …
体型   全部  [大胸] [多毛] [贫乳] [平胸]
行为   全部  [潮吹] [口交] [内射]
```

---

## 安装

### 方式一：加插件源（推荐，可在任意机器重复）

1. Stash → **设置 → 插件 → 可用插件 → 添加源**
2. 粘贴：

   ```
   https://raw.githubusercontent.com/FACT0RIZATION/stash-javdb-facets/main/index.yml
   ```

3. 列表里出现 **JavDB Facets** → 点安装
4. **设置 → 插件** 里确认已启用，刷新页面

Stash 会把 zip 解到 `plugins/JavdbFacets/`，之后升级直接点「检查更新」即可。

### 方式二：手动装

下载 `JavdbFacets.zip`，解压后把里面的文件放进 `<Stash 配置目录>/plugins/JavdbFacets/`，重启或点「重新加载插件」。

### 方式三：本机直接放目录

把 `plugins/JavdbFacets/` 整个文件夹复制进 Stash 的 `plugins/` 下即可，插件是从本地目录加载的，不依赖本仓库。

---

## 用法

| 位置 | 说明 |
| --- | --- |
| 顶部导航「首页」 | 插件自己的页面 `/jfhome`：合集+散片混排 / 只看合集 / 只看散片、搜索、排序、补标签 |
| 短片页顶部 | 注入同样的筛选条（依赖 Stash 现有 DOM 结构） |
| `?jf_check=1` | 打开插件自检面板，逐条列出依赖契约是否还在 |

- 行内 chip = 该顶层标签的子标签；带 `+` 的还能再展开下一级，选中**父标签等于选中整棵子树**。
- **并集 / 补集** 两个勾选框切换多选语义。
- **补标签** 按钮按 `路径 → 标签` 规则扫库补标签，只加不删，可反复跑。
- 筛选状态存在 sessionStorage，切页/刷新/从详情页后退都能恢复。

详细设置项见 [plugins/JavdbFacets/README.md](plugins/JavdbFacets/README.md)。

---

## 升级 Stash 之后

插件本体是 `plugins/JavdbFacets/` 下的文件，Stash 升级不会动它、不会动 `config.yml` 里的 `JavdbFacets:` 段、也不会动库和硬盘文件名。会变的是它依赖的外部契约：

| 契约 | 断了会怎样 |
| --- | --- |
| `window.PluginApi`（React / Bootstrap / ReactRouterDOM / ReactFontAwesome） | 插件整个不启动 |
| `PluginApi.patch.instead` + 组件名 `MainNavBar.MenuItems` | 只丢「首页」导航项，`/jfhome` 仍可直达 |
| DOM `.filtered-list-toolbar` | 只丢短片页的筛选条，首页不受影响 |
| `.jf-home-root` | 插件路由页渲染不出来 |
| `Group.scene_count` / `sub_group_count` | 合集卡片信息不全 |
| `Tag.parents` / `tagCreate(parent_ids:)` | 层级标签、补标签挂父级失效 |
| `pushState` + `popstate` | 点卡片退回整页重载 |

自查：打开 `/jfhome?jf_check=1`，`✗` 那一行就是断点。

---

## 改代码

```
plugins/JavdbFacets/   插件源码（改这里）
build.ps1              打包：同步 → 压缩 → 重算 sha256 → 生成 index.yml
index.yml              插件源索引（提交进仓库）
JavdbFacets.zip        打包产物（提交进仓库，raw 直链要能取到）
```

改完执行：

```powershell
.\build.ps1
git add -A; git commit -m "feat: ..."; git push
```

Stash 端在「可用插件」里点「检查更新」就会拉到新版本（比的是 yml 里的 `version`）。

## 许可

MIT
