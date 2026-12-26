# offline-whiteboard（Windows / 中文离线白板与绘图工作室）

100% 本地离线、零外部网络请求、免账号安装的视觉白板与流程图工作台。支持无限画布、中英日韩（CJK）智能自动换行、菱形流程图、MV/视频分镜框、自由画笔、截图粘贴、Mermaid 互转、矢量 SVG / 高清 PNG / Markdown 导出，以及零依赖 Node.js 命令行工具。

## 为什么选择这个增强版？

- **100% 离线零联网**：不拉取任何 Google Fonts、CDN 脚本或统计接口，断网/内网同样秒开。
- **真正好用的中文 / CJK 排版**：修复原版仅按空格分词导致中文/日文/韩文段落溢出便利贴不换行的 Bug，内置 Windows 中日韩系统字体栈与行缓存。
- **多白板工作区 + 5 套场景模板**：顶部直接切换/新建白板（空白、流程图、MV 分镜板、三列看板、思维导图），自动迁移旧版 `offline-whiteboard-v1` 数据。
- **更多画图元素与交互**：
  - `D` 菱形判断框（支持精确四边射线吸附连线）
  - `P` 自由画笔与半透明荧光笔（自动 RDP 曲线简化平滑）
  - `F` 分镜 / 分区框（拖动框体自动携带框内元素）
  - `I` 插入图片 / 画布拖放 / **`Ctrl+V` 直接粘贴剪贴板截图**
  - 双击箭头编辑连线文字，支持虚线、双向箭头、弧线、智能对齐参考线、吸附网格 (`G`)、搜索定位 (`Ctrl+F`)、小地图 (`M`) 与演示模式 (`Shift+F`)。
- **4 套护眼主题**：浅色素白 / 护眼暖纸 / 深空夜读 / 工程蓝图，导出 PNG/SVG 自动同步配色。
- **Mermaid 双向转换**：可直接粘贴 AI 生成的 `flowchart TD` 代码秒变可编辑白板，也可反向导出 `.mmd` 或 `.md` 大纲。

## 快速上手（Windows）

### 方式一：直接双击启动

1. 双击仓库根目录下的 [start-whiteboard.bat](start-whiteboard.bat)（推荐，自动启动本地服务并在浏览器打开），或直接双击 [index.html](index.html) 使用。
2. 快捷键速查：
   - `V` 选择 · `H` / `空格` 平移 · `N` 便利贴 · `R` 矩形 · `D` 菱形 · `O` 椭圆 · `T` 文字 · `P` 画笔 · `F` 分区框 · `A` 连线 · `I` 插图
   - `Ctrl+F` 搜索 · `Ctrl+D` 复制 · `Ctrl+L` 锁定 · `[` / `]` 调整层级 · `G` 吸附网格 · `M` 小地图 · `Shift+F` 演示模式

### 方式二：命令行 CLI（Node.js ≥ 18，零依赖）

```powershell
# 1. 启动本地白板服务并自动打开浏览器
node bin/whiteboard.mjs serve --port 8080 --open

# 2. 将 Mermaid 流程图直接转为白板 JSON 或矢量 SVG
node bin/whiteboard.mjs mermaid flow.mmd -o flow.json
node bin/whiteboard.mjs mermaid flow.mmd -o flow.svg --theme blueprint --grid

# 3. 将导出的 whiteboard.json 渲染为高颜值矢量 SVG 或 Markdown 大纲
node bin/whiteboard.mjs svg whiteboard.json -o diagram.svg --theme warm
node bin/whiteboard.mjs markdown whiteboard.json -o outline.md

# 4. 体检校验白板 JSON（检查断链、元素数、CJK 字符数）
node bin/whiteboard.mjs check whiteboard.json --json

# 5. 一键打包为单文件便携版 HTML（拷到 U 盘随处双击即用）
node bin/whiteboard.mjs bundle -o offline-whiteboard-portable.html
```

## 运行自动化测试

```powershell
node --test tests/*.test.mjs
```
