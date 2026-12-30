# MGX Auto 0.15.1 本机复核接口

实验人员直接看《01-试用说明》。本页给集成人员使用。解压后使用自带 Node.js 的 `Start-Windows.cmd` 或 `Start-Mac.command`，仅启动服务可附加 `--no-open`。服务只监听 127.0.0.1 的随机端口，网页向本机服务提交由浏览器生成的证据。原始 CZI/TIFF、分割、应用编辑和导出都在浏览器内处理。

## 请求约定

所有 /v1 请求须带 `X-MGX: 1`。POST 还须带 `Content-Type: application/json` 和与本机服务完全一致的 `Origin`。不要通过代理、局域网或共享端口暴露服务。一个服务进程共用一组凭据，请在自己的可信电脑上操作，结束后退出。以下命令在 macOS 或 Linux 上执行，端口以启动窗口显示为准。

```sh
MGX=http://127.0.0.1:12345
curl -H 'X-MGX: 1' "$MGX/v1/auth/status"
```

|方法与路径|用途|
|---|---|
|GET /v1/auth/status|返回 apiKey 配置状态、model 和 chatgpt 的 connected、authorized、pending、welcome、accounts、message 等，不返回密钥或令牌|
|POST /v1/auth/key|正文为 `{"key":"..."}`，空字符串清除。优先通过本机界面输入，或启动前设置环境变量 OPENAI_API_KEY 和可选的 OPENAI_MODEL|
|POST /v1/auth/chatgpt/start|正文为 `{}`，可传 accountId 选择既有注册、new 选择其他账号，consent 为 true 时重新请求授权。返回官方登录链接，浏览器回调在单独的本机随机端口 /auth/callback|
|POST /v1/auth/welcome|用户知悉套餐用量提示后传 accountId 确认。仅完成身份登录时不能推理|
|POST /v1/auth/logout|正文为 `{}`，断开当前登录并尝试撤销刷新令牌|
|GET /v1/models?provider=api|获取当前 API 项目的模型 ID。也可指定 chatgpt 获取已授权账号的模型列表。模型需支持多图及结构化输出|
|GET /v1/study|返回本机实验库 `{revision,book}`，新库 revision 为 empty|
|POST /v1/study|同一结构，使用上次读取的 revision 进行整库校验和事务保存。并发冲突返回 409|
|GET /v1/study/previous|返回上次保存前的 `{revision,book}` 或 null。恢复时将该 book 与当前 revision 一起提交|
|GET /v1/rubrics|读取当前系统用户保存的规则，返回 `{revision,book}`，无需登录|
|POST /v1/rubrics|用读取到的 revision 和完整 book 更新规则，返回新的 `{revision,book}`，并发冲突返回 409|
|POST /v1/auth/check|正文为 `{}`，只访问公开的登录配置和验证公钥。Windows 默认沿用当前用户的系统代理，优先遵循显式配置的 HTTPS_PROXY 及 NO_PROXY 例外|
|POST /v1/reviews|提交一份经用户同意的判断请求，HTTP 202 返回 id|
|GET /v1/reviews/{id}|查询 pending、completed、failed 或 cancelled。成功时 result 含 candidate_id、evidence_ids、reason 和 next_check|
|POST /v1/reviews/{id}/cancel|正文为 `{}`，取消未完成的请求。已经发送的内容可能产生用量|
|POST /v1/reviews/{id}/decision|传 revision、candidate_id、decision。可选 accept、reject 或 defer。编号和原任务版本必须匹配，defer 候选不能采纳为修改|
|POST /v1/decisions|传 items 数组，每项为上述决定字段加 id。全部校验通过才记录这一批|

## 一次判断

在浏览器里复核时可直接查看所发图像和指标。以下示意需要将图片占位字符串换成实际 PNG 或 JPEG 的 data URL，并经实验负责人同意。只把可供选择的编号和文字传给模型，操作参数由调用方留在本机。

```json
{
  "provider": "api",
  "model": "gpt-5.4-mini",
  "case_id": "sam_0",
  "revision": 1,
  "stage": "sam",
  "context": "请检查目标区域和外围组织的边界。",
  "images": [
    {"id":"field","caption":"0 h 投影","data":"data:image/png;base64,..."},
    {"id":"alt","caption":"黄线为收缩后的选区","data":"data:image/png;base64,..."}
  ],
  "candidates": [
    {"id":"smaller","label":"采用图 alt 的黄线"},
    {"id":"keep","label":"保留当前方案"},
    {"id":"defer","label":"交给人工复核"}
  ],
  "consent": true
}
```

`stage` 支持 sam、noise、segmentation、lineage。上下文最多 6000 字，1 到 12 张图片，每张 data URL 不超过 8 MiB，整包不超过 24 MiB，候选最多 24 个且包含 keep 与 defer。ID 只用字母、数字和 `_.:/-`，最多 128 字符。每次调用将产生一项多图判断。失败或中止不重试、不切换账户。最多同时处理两项，单次最长 180 秒，进程内最多保留 2000 项近期记录。

```sh
curl -H "Origin: $MGX" -H 'X-MGX: 1' -H 'Content-Type: application/json' \
  --data-binary @review.json "$MGX/v1/reviews"
# 将 ID 替换为返回的任务 id
curl -H 'X-MGX: 1' "$MGX/v1/reviews/ID"
```

调用方需要按当前几何版本、图像和细胞编号核对建议。决定接口只登记选择，实际修改由页面在本机执行。模型无法提供新像素坐标、文件路径、命令或密钥。重新分割、手动修改、撤销或更新追踪后，旧建议失效。未确认的关系依然作为候选导出。

## 数据和授权

API Key 与 OAuth 令牌仅留在进程内。ChatGPT 本机注册映射及首次提示确认状态保存在用户目录的 `.config/mgx-auto/registrations.json`，重新启动需重新登录。服务通过 OpenAI Responses 接口执行判断，使用 store=false 和 stream=true。关闭保存选项并不代表数据从未离开本机。导出的记录可能含实验信息。仅在获准时发送，未获准请用独立 HTML。

ChatGPT 套餐入口面向符合条件的账号和客户端，登录与套餐权限分别校验。可参阅 [接入条件](https://developers.openai.com/siwc/quickstart)、[本机授权](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)、[模型和推理](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) 及 [用量管理](https://chatgpt.com/settings/usage)。

## Rubric 的存储和请求

规则库在本机当前系统用户的 `.config/mgx-auto/rubrics.json`，与登录凭据分开。读接口的 revision 是不透明字符串。book 必须为 `{"version":1,"scopes":{...}}`，scopes 完整包含 global、sam、noise、segmentation、lineage。每个范围使用 `{"allowEdits":true,"rules":[{"enabled":true,"text":"需要连续边界"}]}`。每组 0 至 8 条，每条 1 至 320 个 UTF-16 码元。文件导入和导出只使用 book。多窗口同时保存时，请先导出自己的编辑，再重新读取并核对。

网页按每个案例生成本次启用的规则快照。在 POST /v1/reviews 的原有正文中增加以下两个字段，替换 revision 占位文字。

```json
{
  "rubricRevision": "从 GET /v1/rubrics 获得的 revision",
  "rubric": {
    "allowEdits": false,
    "allowCellEdits": false,
    "rules": [
      {"scope":"global","text":"看不清关键结构时交给人工。"},
      {"scope":"sam","text":"检查左侧过渡区的边界是否连续。"},
      {"scope":"case","text":"本例优先核对右上方的亮斑。"}
    ]
  }
}
```

- rubricRevision 用于防止误用其他窗口已更改的规则，独立于图像的整数 revision。单次决定和批量决定的各项也可携带 rubricRevision。保存后重新读取该值。过期请求返回 409。
- 接口保持旧客户端兼容。直接调用 /v1/reviews 时，调用方须显式提供本次 rubric，未提供时沿用内置提示词，不读取规则库、不附加个人规则。使用与前端相同的逻辑可引入 `service/prompts.mjs` 中的 `stageRubric(book, stage, extra, hasCells)`。extra 是当前案例的附加文字，hasCells 表示存在分割修改候选。
- 仅传启用的规则，省略 enabled。允许 global、当前阶段及一条临时 case 规则。亲子复核有可用的分割候选时还可包含 segmentation 规则。服务重新按范围为标准分配编号，不接受用户自定义执行指令、端点或操作。allowEdits 为 false 时只保留 keep、defer。allowCellEdits 为 false 时不允许 add_、auto_、merge_、shape_cell_ 分割操作。
- 启用了文字规则时，原有结果额外包含 rubric_checks 数组，每个编号须有且只有一项 `{"id":"G1","status":"pass","note":"核查依据"}`。status 支持 pass、fail、uncertain。缺失或未知 ID、无效状态和无效候选会使请求失败。任一适用规则未通过且模型仍推荐方案时，程序改为 defer。亲子复核里的额外分割标准仅约束分割改动。
- 状态和依据来自模型，不能独立证明图像判断正确。发送前请取得授权，应用前保留人工核对。保存和预览不会向模型发送任何内容。临时要求不会写入规则库，已参与判断的规则和核查内容会进入导出的 Excel。

## 0.7 局部边界微调

复核请求可选字段 `boundaries` 仅传编号图与实际步长。坐标、完整标签图和操作对象保留在用户电脑。没有可用目标时省略该字段或给空数组，回复协议与旧版相同。包含目标的请求需同时加入对应候选与编号图。一个 SAM 请求至多一个目标，细胞复核可提供至多两个目标。以下为单个请求的部分字段。

```json
{
  "stage": "sam",
  "boundaries": [
    {"candidate_id":"shape_sam","image_id":"anchors_sam","count":20,"step_um":1.6}
  ],
  "candidates": [
    {"id":"shape_sam","label":"局部调整 SAM 边界"},
    {"id":"keep","label":"保持"},
    {"id":"defer","label":"人工复核"}
  ]
}
```

- SAM 使用 `shape_sam` 与 `anchors_sam`。细胞使用 `shape_cell_0_169` 与 `anchors_0_169` 这样的配对，帧号为 0 或 1，count 固定为 12。微调按钮决定可提交的候选集。Rubric 和模型结果校验也适用于此类建议。
- 在模型可用的候选包含局部调整时，返回对象增加 `moves`。选择局部调整须同时引用对应编号图，返回如 `[{"point":3,"steps":-2},{"point":4,"steps":-1}]` 的数组。向内取负，向外取正。每项移动 1 到 3 步，一次允许 1 到 4 个不同点，须位于环上连续六个 SAM 编号或四个细胞编号内。编号从 1 起算，允许跨越首尾。其他候选须返回空数组。
- SAM 的每步目标距离按等效半径的 4% 选取，限制在 0.5 至 2 µm，局部平滑过渡。跨界、自交或投影面积变化超过 15% 会被拒绝。细胞步长由 XY 标定乘 2 决定，最终变化受离散网格约束，须通过连通性、邻接关系、锁定状态、网格重建和 30% 面积变化限制。上述界限是本版编辑限制，不能充当生物学判据。
- 成功接到模型建议不代表局部几何检查已通过。网页根据当前分析版本解析局部位移，展示本地变动预览，应用时校验最终形状。集成客户端也须自己验证几何、标签、锁定和用户确认。服务不会直接更改图像文件。


## 0.8 选区与分割复核

- 本机通过多方向剖面估计谷底，缺少可靠回升依据时使用备用轮廓。对比图和侧面调整只在本机生成。应用后的轮廓进入后续证据与导出。
- 分割采用两轮壁信号引导的细化，并在 MGXM 中重建交汇处的共享三角面。界面、面积和导出使用同一份网格。局部微调的编号点对应平滑后的轮廓，程序会把它们映射回原始标签网格再重建。小幅联动的邻格也会显示面积变化。
- 疑似漏格继续使用 `add_` 候选编号。复核端只接受本机生成且通过拓扑检查的空白填补方案，禁止覆盖已有细胞和被手工删除的区域。人工在主界面可用「添加细胞」主动恢复手工删除的区域。
- 服务请求字段、登录方式、规则文件结构保持兼容。复核记录不代替人工的最终确认。

## 0.9 分割与跨期核查

- 两期分别评估 Z 层序。SAM 案例增加首末两侧的表面评分，供模型与原始切面对照。分数用于比较同一份堆栈的两个方向。三维交互视图在本机渲染。
- 细胞分割复核关注亮壁连续性、两端连接、内部强度和极小格。初次分割剔除整条网格轮廓未能落在 SAM 内的细胞。人工和 Agent 对细胞的修改也要通过这个检查。
- 当两个相邻的 0 h 细胞都主要映射到同一个 24 h 细胞时，自动关联暂缓。相关案例补充双方编号和覆盖比例。复核者可比较两张投影后修正分割。全局配准差时跳过这项检查。
- 本机导出的 analysis.xlsx 记录两期平均面积、asy 与 parents 数据行数之比及跨期核查。分裂与不对称性 JPG 将同一母格的结果应用到 24 h 后代。接口请求格式保持兼容。

## 0.11 自适应表面与 SAM 选区

- 阈值按时间点独立设置。1.00× 使用各区域自己的背景、噪声与信号分布。手动倍数在 0.50 和 1.80 之间，影响局部阈值高出背景的部分。表面方向使用独立的基准值。
- 滑动期间只使用浏览器中的缩略堆栈。保留所有 Z 层，按缩放比换算 XY 尺寸。采用时从原始堆栈完整计算或复用刚生成的同倍数原分辨率预览。未采纳的投影不会进入分割、复核证据或导出。
- SAM 复核证据增加阈值统计、中央表面覆盖比例和推算点。模型使用原有候选和边界微调接口。自动选区沿用 0.9 版的公共参考半径和局部谷底约束。缺乏局部谷底支持的点标橙色供复核。
- analysis.xlsx 概览记录表面设置和自动选区的方向支持度。「边界核查」记录控制点来源与 XY 坐标。覆盖比例和方向支持度均为复核提示，不能直接解释为正确率。


## 0.11 双期视图和实验记录

自动旋转仅作用于主编辑器的 0 h 画面，ROI、细胞标签、Agent 证据图和导出使用原坐标。旋转不参与分割或谱系配准。

`book` 为 `{version:1,groups,samples}`。组含 id 与 name。样本含 id、groupId、name、createdAt、updatedAt、result。时间使用 UTC ISO 字符串，编号使用 UUID。组名唯一、组内样本名唯一，各为 1 至 60 个 UTF-16 码元。每组至多 30 对，最多 3 组。备份 JSON 只包含 book。该库不随模型请求发送。

result 保存两份原文件名 files、按时间点用冒号连接的 SHA-256 摘要 key、弱配准标记 poor，以及与单样本结果等同的 size、parents、asy 明细行，不含表头，公式位置保存未舍入数值。文件对按内容去重。meanSize 为首期面积均值，rate 为 asy 行数除以全部 parents 行数，存储为 0 至 1 的比例。meanAsy 为全部 asy 的均值，无双后代时为 null。汇总、图表和导出的分裂比例均用百分数。

每组最少两个有效样本参与检验。参数法使用 Welch 双侧 t 和三组 Welch ANOVA。秩检验采用并列平均秩，Mann–Whitney U 的双侧 P 为较小包含等号的尾概率乘二，最高为 1。Kruskal–Wallis 包含并列校正，分组方式不超过 1,000,000 种时穷举置换，超过时采用自由度为 2 的 χ² 近似。三组按同一指标的三个计划比较做 Holm 校正。无效比较的 P 和标记留空，仍按计划的三个比较校正。分组 Excel 的数值为导出时快照。

## 0.12 批量分析与生长速率

原图队列在浏览器内逐对执行，使用同一套分割、配准与导出函数。不会调用模型，也不会写入实验库，直到用户确认保存。批量保存只增加未重复的样本，同一批增删、改名或换组各自以一次版本校验和事务提交。

双期 result 增加 hours（现有 0 h 和 24 h，固定为 24）、growth、meanRgr、edges。批量未复核的自动结果另外标记 provisional 为 true。growth 的每行依次为母格 ID、母格面积、后代编号字符串、后代数、后代总面积、面积比、间隔小时、RGR（h⁻¹）、RGR（%/h）。0.12 只计算整组后代状态为人工确认或人工指定的母细胞。meanRgr 为完整母格的平均 RGR（h⁻¹），没有有效关联时为 null。界面与组统计展示 %/h。

edges 的每行包含原 parents 十列，随后是母格面积、后代面积与母格面积之比、排除原因。排除行不再属于 parents，二者仍合并覆盖原始 24 h 编号。rate 按纳入的 parents 计算，无纳入行时为 null。0.11 记录仍用原字段、原值，打开时不补算。新版首次保存后使用独立的 study-v12.sqlite 或浏览器 v12-current 与 v12-previous 记录。

## 0.13 自动关联与生长速率

双期 result 增加 `growthMode`。默认值 `all` 表示按 parents 保留的全部最终关联计算生长速率。未关联、已解除、外圈排除及未应用的建议不计入。值为 `manual` 时使用 0.12 的逐组确认方式。两种方式下都保存原始关联来源，asy_confirmed 的标准不变。批量自动候选保留 provisional 标记，同时按当前关联预计算 growth 和 meanRgr。

无 growthMode 但有 growth 的记录按 0.12 方式校验。用户可先预览再确认，使用 size、parents、hours 和原有排除结果补算。该操作仅重建生长速率明细、均值和计算方式，更新修改时间，保留样本 ID、其他指标与关联来源。补算不会改写下载的旧文件。无 growth 的 0.11 记录不进行此操作。

同一用户首次使用时优先读取 0.12 的库，缺失时再读取 0.11。首次写入在独立的 study-v13.sqlite 或浏览器 v13-current 和 v13-previous 中进行，并保留一次回退。

## 0.14 项目、单期和 SAM 测量

`GET /v1/study` 仍返回 `{revision, book}`，写入时 `POST /v1/study` 必须携带原 revision。book 使用 `{version:2, projects, outputDefaults?}`。每个项目为 `{id, name, groups, samples}`，组增加整数 capacity（1–50）。新项目预建 2 个组，每组 12 个空位。最多 10 组，每个项目的样本按内容去重。组内顺序按 samples 中的相对顺序读取。项目名全库唯一，组名项目内唯一，样本名称组内唯一。空位没有样本对象，不计入统计。所有项目和偏好共用一次撤回与并发版本检查。快照上限为 256 MiB。

旧库读取顺序为 0.13、0.12、0.11。首次写入建立 study-v14.sqlite 或 IndexedDB 的 v14-current、v14-previous。旧 JSON 备份可导入，已有组保持原名称和顺序，容量至少 12，并覆盖现有样本数量。旧记录未保存三维形貌，不推断缺失值。

单期 result 使用一项 files、单文件十六进制 SHA-256 key 和五列 size（编号、面积、X、Y、Z）。parents、asy 为空数组，rate、meanAsy 为 null，不包含生长和边缘字段。时序 result 的原字段与 0.13 相同。新结果包含 sam，按输入顺序保存一或两个测量对象。

- count 为统计纳入的细胞数量，与 size 或 parents 的行数一致。area 为选区内三维三角曲面裁切后面积，projectedArea 为平面投影面积，均为 µm²。radius 为 √(projectedArea / π)，单位 µm。
- arc 为平均圆心角（rad），curvature 为平均曲率绝对值（µm⁻¹），profiles 为有效方向数。过投影多边形形心每 10° 取一条直径，沿标定后的高度场取剖面并拟合圆弧。18 条中少于 9 条有效时，角度和曲率留空。选区内缺少必要高度则曲面面积留空。
- 组统计的 0 h 指标包含单期样本，24 h 与两期之间的指标仅取时序样本。比较 3–10 组时，每个指标按该次比较的全部计划组对做 Holm 校正。图形的参照组仅限制连线显示。
- outputDefaults 可含 pair、single、study 三个字符串数组。前两者选择 ZIP 文件和 Excel 明细，study 按 s- 前缀选择工作表、m- 前缀选择统计指标。导出偏好不裁剪保存到实验库的测量明细。样本名不会随复核请求新增发送。

## 0.15 分层测量和存储

0.15 延续上一版的项目接口。新库写入 study-v15.sqlite 或浏览器的 v15-current、v15-previous，首次保存前依次回溯 0.14、0.13、0.12 和 0.11。没有 layer 字段的记录始终属于 L1。L2 在 result 中增加 layer = "L2" 和 layerInfo 数组，按单期或 0 h、24 h 排列。原文件内容哈希不变，重复检查使用层名和原文件哈希的组合。项目、分组和容量共享，记录、统计、选中导出、补算与批量管理按层筛选。两层同名样本可在同一组中共存。

- depth、thickness 为所选投影带中心和全宽，单位 µm。corrections 为应用的局部校正次数。coverage 和 lowConfidence 为占最终选区的比例，后者仅计已覆盖且置信值为 1–127 的像素。medianDepth 为初始选区内有效位置的估计层间距中位数，单位 µm。单样本工作簿另存每次修正的位置和请求位移，实际位移受 L1 和下一层位置的约束。
- 提取使用现有 L1 的表面方向和 0.9 µm 网格偏移，按标定后的三维法线采样。局部峰须有两侧谷底。优先采用有邻近射线亮度变化、局部层厚和细胞邻接支持的第一组埋藏峰。若 L1 已经分割且选区一致，则使用当前标签，其他情况尝试临时分割。无可靠标签时仍可使用相邻射线。将三维交点按落点的实际 XY 坐标重建为独立高度场，每个 XY 只能表示一个界面。
- L2 高度场没有额外的 0.9 µm 偏移。局部修正在物理半径内平滑衰减，投影沿修正后界面的法线进行三线性采样，取窄带加权平均。深层峰用于限制采样带。深度不足、过陡或缺乏证据的区域会被降置信或留空。荧光仅来自原始图像，局部增益和去噪只用于显示与分割，不写回输入。
- 计算面积前剔除网格插值涉及无效高度的完整候选格。人工操作越过支持区域则取消该次操作。保留细胞的面积来自导出网格三角面，整个选区的面积需要完整高度场。低置信采样点占比至少 20% 的细胞标为待查，不自动剔除。每层独立沿用原有追踪、边缘排除、RGR 与分裂指标。无原图批量 L2 自动确认。
- 勾选 qc 时，L2 每期附带 L2-confidence.png，以及三张单页 TIFF。L2-projection.tif 保存原始强度单位的投影均值，L2-height-um.tif 保存相对堆栈中心、与 MGXM 一致的 Z 高度（µm），两张图无效点均为 NaN。L2-confidence.tif 为相对证据分数，0 表示无投影。L2-maps.json 记录标定和换算方法。双期文件名含时间点前缀。全部数值图沿用原始 XY 坐标，包含选区边界外的可用邻域，统计仍受选区约束。
- L2 界面审查与校正由人完成。细胞及关联阶段仍支持按需复核草稿。层间界面没有人工标注真值时，只能评估投影覆盖和相对证据，无法把置信度解释为准确率。层间信号混叠、深层不完整或局部褶皱时，应对照原始剖面判读。
