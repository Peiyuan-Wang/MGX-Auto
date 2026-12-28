# MGX Auto 0.8 本机复核接口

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
