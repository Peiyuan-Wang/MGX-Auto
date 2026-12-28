# MGX Auto 0.8

从茎尖分生组织（SAM）的单通道显微图像堆栈提取表面、分割细胞、测量面积，并为两期数据生成亲子关联候选。实验人员可在导出前检查 SAM 选区、细胞边界与分裂情况。支持离线使用和可选的 Agent 复核。

**[下载 0.8 试用版](https://github.com/Peiyuan-Wang/MGX-Auto/releases/tag/v0.8)**　·　[试用说明](guide.txt)　·　[Windows 登录检查](guide-login.txt)　·　[本机 API](API.md)

## 快速开始

1. 在发布页下载对应系统的免安装 ZIP，完整解压到新文件夹。Windows 双击 `Start-Windows.cmd`，Mac 双击 `Start-Mac.command`。两个包各自包含 x64 和 ARM64 的 Node.js，启动器不会替换系统安装。纯离线分析可直接下载并用 Chrome 或 Edge 打开 `MGX-Auto-0.8.html`。
2. 选择同一样本的 0 h 与 24 h 原图。单期面积分析只放左图。支持与试用样例同类型的未压缩 CZI 和普通多页 TIFF。请核对空间标定和层序。
3. 点「查看侧面」核对 SAM，观察从顶部向外重新上抬前的谷底。需要时涂掉突起、更新投影。默认沿表面法线投影 2–4 µm。
4. 确认分割时，白色虚线保留选区。可定位空白、点击或圈选补回漏格、修改共边、撤销和重做。双期分割改动后更新追踪，再确认母子关系。
5. 下载结果 ZIP。网格使用 MGXM 格式，JPG 展示投影与统计图，`analysis.xlsx` 收录面积、分割核查和 SAM 坐标。双期数据还包括亲子关系及不对称性。

## 复核与数据

- 纯离线网页在本机处理数据。使用联网复核时，请先确认可以把选中的证据图、指标、候选、备注及适用规则发送给模型。模型建议须经人工采纳并应用。
- 自动分割按二维标签中心是否落在选区内保留整格，三维质心投影越界时另行提示。双后代关系需要对照原始信号复核。
- 仓库与发布附件不含实验原图、样本结果、个人规则或登录凭据。请将实验数据及导出的复核记录单独保管。

## 从源码运行

在仓库根目录使用 Python 3.11+ 和 Node.js 26。前端依赖已随源码提供。构建脚本默认使用 PATH 中的 `node`，也可以用环境变量 `NODE` 指定可执行文件。

```sh
python3 build.py
node --test tests/*.test.mjs
node service/server.mjs --open
```

构建生成 `dist/MGX-Auto-0.8.html`、试用说明和 `service/app.html`。本机服务监听随机回环端口，按 Ctrl+C 退出。可选界面测试需要 Playwright 和本机 Chrome，可运行 `node tests/browser-check.cjs` 和 `node tests/rubric-editor.cjs`。

### 重新打包

仅打包时需要从 v0.8 发布页下载 Windows 和 Mac 两个原始 ZIP，按 `package.py` 的 `RUNTIME_SOURCES` 文件名放入 `runtime-cache/`。脚本校验 SHA-256 后，仅复用包内运行时、清单和许可。应用和启动器均从此仓库构建。

```sh
python3 build.py
python3 package.py
python3 tests/release.py
```

生成物在 `dist/`。macOS 另可运行 `python3 tests/launcher.py`，在临时用户目录验证解压、启动和规则记忆。

### 第三方组件

- [OpenCV.js](vendor/opencv.js) 来自 `@techstark/opencv-js` 4.10.0-release.1，保留原文件及 [Apache 2.0 许可](vendor/LICENSE)。
- 免安装包提供 Node.js v26.15.1，随包附有 `runtime/LICENSE` 和校验清单。
