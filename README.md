# 自媒体运营

独立 macOS 工具。个人资料、设置及已链接的文件沿用本机路径。

构建需配置 `STUDIO_TIME_ZONE_SIGNING_SHA1` 为代码签名证书的 SHA-1 指纹。签名身份位于专用钥匙串时，可同时通过 `STUDIO_TIME_ZONE_SIGNING_KEYCHAIN` 指定钥匙串路径。运行 `./build.sh` 生成 ZIP，或运行 `./build.sh OUTPUT_DIR --trial BETA_NUMBER` 生成独立试用包。

本机试用可用自签名身份，面向其他 Mac 分发时使用 Developer ID Application 签名并办理公证。升级同一应用时复用原签名证书，因为应用与时区助手会双向校验签名。时区切换需要在应用中点「启用一键切换」，并按 macOS 提示完成首次授权。升级后应从应用实际往返切换北京时间与纽约时间，并恢复测试前的时区。

## 电商图文填稿

在「内容分发」选择包含主图和 UTF-8 文案的文件夹。主图从 main-001.png 开始连续编号，按数字排序。详情图和来源图不参与上传。优先读取 note.txt，只有一份 TXT 时也可使用其他文件名。文案示例如下。

```text
标题
示例标题

正文
第一段。

第二段。

#穿搭 #包包
```

核对预览后，分别设置小红书和抖音的 Safari 账号。小红书默认 Second Account，抖音默认不分发。两平台共用主图和文案，话题另起一行。小红书仅对 #STATIQ 在没有同名结果且出现精确匹配的新建选项时选择新建。此模式不设置定时，填稿结束后由用户在平台编辑器手动发布。

运行 `node --test Tests/*.cjs` 检查脚本。运行 `bash Tests/shop-check.sh 项目目录 可执行文件路径` 检查图文解析和打包，无需登录或上传。

## 1688 铺货

0.1.28 支持指定阿里图库旧 HTTP 图片路径。只走 HTTPS，旧 ibank 域名映射至 cbu01.alicdn.com，保存前按原顺序核对图片、解码和尺寸。网页归档离线提取最多 256 张候选图，按实际文件头保留 HEIC 和 HEIF 原件。其他读取方式仍限制为 60 张。

在 Safari 的 Second Account 中登录 1688，允许来自 Apple 事件的 JavaScript。在「铺货」粘贴 HTTPS 商品详情链接。操作期间保持当前 Safari 窗口和标签页。仅保存归档会把 Web Archive 写入下载目录。工具逐屏滚至正文「同款推荐」，缺少该标题时停在详情末尾，核对详情图并排除推荐卡片。

「保存并铺货」在归档校验后自动提交至预设的小红书「STATIQ的店」。目标不明、多店同时勾选或页面变化会停止。上架状态由店铺设置决定。若未收到明确成功提示，先核对店铺记录再决定是否重试。

## 命令行

应用内入口为 `Contents/MacOS/Tool --cli --help`。正式版 可用同目录的 `./media` 代替 `Tool --cli`。

```sh
./media stock "$URL" --submit
./media distribute "$PROJECT" --target xiaohongshu:second --target douyin:first
```

以上命令只预检。添加 `--execute` 后实际操作 Safari，stock 默认仅保存，带 `--submit` 才保存并提交单店铺货。分发按顺序填稿，所有目标预检通过才开始，不定时，不发布。不要同时操作图形界面。标准输出为单个 JSON，进度写入标准错误。退出码 0 表示当前命令成功，1 表示错误，3 需人工核查。保留 archive、results 和 currentTarget，遇到中断或不确定状态请核实店铺或草稿，禁止自动重试。

运行 `python3 Tests/cli.py ./media` 验证离线契约。

### 离线提取单一规格表

0.1.32（构建 33，CLI 10）新增单件代发核价。每次采集运行 `./media launch stock "$URL" --supply-prices`，预检后加 `--execute`。仅用于保存，禁止与提交选项同用。每次新建 Downloads 网页文件，仅采信本次命令的回执。商品页面的单组规格按名称读取 SKU 编号，并保存到文档 meta。仅在已有辅助功能权限、未选任何数量、单件包邮且代发选择入口唯一时打开官方面板。只核对当前账号、商品、dxOrder 模式下的可见报价，不操作面板内按钮。WebArchive 中的 StudioSupply 保存报价时间及规格数据，不保留整个面板或账号信息。

离线按完整名称、编号和单位一一核对，最低价须与单件起价一致。用 skuWithIds、skuWithSupplyPrices 和 supplyWarning 检查缺项，不能仅根据 ok 判断。单件包邮按面板计另付运费 0，具体目的地、偏远地区例外及实供仍须核实。

用 `./media launch stock "$URL"` 预检，确认 action 为 archive、profile 为 second、商品编号一致且 submitted 为 false 后，加上 `--execute` 仅保存。已有网页归档可直接用 `./media launch collect "$URL" --webarchive "$FILE"` 离线重读。archive 已返回而 materialError 非空时保留原文件。修复解析后只重读，避免重复访问。

单一「规格」组会额外生成 sku.tsv。用回执中的 skuCount、skuWithPrices、skuWithStock、skuWithWeight、skuWithImages 核对覆盖率。manifest.json 的 skuRows 按原名对应包装重量及原图，多个规格可以共用一图。缺图和缩略图沿用原有检查。offerSummary 和 consignSummary 保留页面摘要。页面标价、页面库存和链接级代发起价不能直接填入单件代发报价及可供库存。supplyReviewRequired 为真时须按规格另核。

### 离线核对单件代发报价

在源码目录运行 `python3 -B Automation/check_supply.py 商品ID 报价表.tsv`。包含此功能的构建也可用 `./media launch check-supply 商品ID 报价表.tsv`。只读本地 UTF-8 CSV 或 TSV，不读取网页、不修改商品。

表头需要「商品ID、颜色、规格、单件代发价、另付运费、运费地区、可供库存、核价日期」。单一颜色或规格填供应商原名。单件包邮的另付运费填 0，金额单位为元，核价日期用 YYYY-MM-DD。未知填待核，批发价、历史价或估算运费可放在额外列，不参与计算。

每张表只放同一商品、同一目的地的报价。状态 0 表示所列行字段齐备且为当日数据，3 表示有待核项，1 表示文件或数据错误。结果不能证明货源齐全或库存实时有效，零库存仍须停卖。

### 国内视频的分平台话题

从 CLI 9 起，视频预检会返回 `videoTopics`。对视频项目，在发布文案分区外单列以下内容。只填写本次需要的平台，话题与正文分开保存。若存在「## 话题」，本次选中的国内视频平台都需要一段非空话题。无该分区的旧项目保留原行为。图文模式不变。

```md
## 话题

### 小红书版

#城市摄影 #街头摄影 #手机摄影 #拍照技巧 #构图技巧 #旅行记录 #光影

### 抖音版

#手机摄影 #街拍 #城市风光 #摄影技巧 #构图

### B站版

手机摄影 城市摄影 构图 教程
```

预检按平台返回去重后的原词。执行时，小红书在视频上传完成后处理一次封面，已保存的缩略图变化时保留回执等待复核。小红书、抖音最终核对正文与编辑器原生话题，实际名称在 `results[].notes` 中。B 站按原生标签回读，并报告替换。若回读有缺失，先检查原投稿页，避免重复上传。

### 填稿后查看话题流量

0.1.31（构建 32，CLI 9）的「内容分发」选择新视频项目时会带入有效的国内话题分区，仍可逐站编辑。每个账号填稿后显示逐词明细，点「复制明细」可复制平台、账号、原词和实际词、数字与单位。B 站按内容选标签，正常填入不因缺少流量数据提示复核。

CLI 预检不读取网络流量。实际执行后按 `results[].target` 区分平台与账号，`topicTraffic` 存放逐词回执。每项含 `requested`、`actual`、`label`、`kind`、`value`、`status`、`needsReview`。数值由平台展示单位换算，平台未显示时返回 null。抖音同名候选行仅有数字时，kind 为 platform，保留原值并注明未标口径。浏览和播放为 views，作品和参与人数分别为 posts、participants。B 站标签为 tag，已填且无数据时 status 为 notProvided。跳过或未确认时 actual 为空。只要有待核项，该站 `topicReviewRequired` 即为 true。READY 仅表示填稿回读完成，勿因需复核而重复上传。

小红书、抖音视频沿用海外匹配器的完整词优先、去重、剔除新建、缩词和候选稳定后排序。当前默认筛选值为浏览、播放或抖音候选展示数不足 1 万、仅有作品或参与人数时不足 100。先滤低量，再从有数据的候选中优先找同名，同组优先看浏览或播放。无数据的同名可保留待核，不自动换为无量的近似词。仅有活跃度也要标明待核。海外保留原有候选排序。这些数值为本地初筛设置，不代表平台门槛或曝光承诺。


### 千帆商品编辑

在 Safari Second Account 登录店铺。已知 ID 时通过千帆搜索框按 ID 精确查询，未绑定时使用唯一货号。无参数 inspect 仅浏览当前列表。需有可交叉核对的货号和商品标题。项目目录内 source-specs-001.txt 应包含原始货号或标题，图片为连续编号的 PNG，单张不超过 3 MB，规格名与页面一致。

```sh
./media product inspect
./media product inspect --id "$ID"
./media product inspect --article "$CODE"
./media product inspect --project "$PROJECT"
./media product fill --id "$ID" --project "$PROJECT" --sku '红色=main-001.png' --sku '黑色=main-002.png'
```

仅最后一条加 --execute 后才操作图片和描述。成功返回 status=review、submitted=false，停在原编辑页面。不提供提交商品命令。发生错误时查看 current 和 completed，先核对编辑页，避免重复上传。不要刷新待审页面。图片会进入千帆图片空间。多规格维度、空规格图、追加图片等需另行实测。

### AI 上新脚本

0.1.30 支持识别颜色筛选按钮。来源只有一个明确高度、平台每行均为颜色加同一高度且完整一一对应时，按颜色匹配。matchedHeight 返回核实的高度，绑定仍使用平台全名。多高度、缺行、重名或不同高度不启用此规则。

0.1.29 支持逐项排除异常规格。先用 `./media launch product inspect --project "$PROJECT"` 核对原始名称、平台名称、规格 ID 和状态。来源末尾混入「;足银」或分号后被截断时，核对 abnormalSourceSpecs、abnormalSpecs 和 remainingSpecsMatch。把实际平台上的异常、缺图、禁用或无有效 ID 的行逐项传给 bind 的 --skip-sku。仅给已核对的正常款传 --sku。不会删除尺寸、代填价格库存或确认删除提示。

有 1688 来源的新品可在 launch archive 预览、归档和复验时加 --pending-note。先核实图片和原件，执行 launch product fill 后仅按成功回执 noteSpecs 撰写笔记。补齐 note.txt 后用普通模式复验并填稿。已有笔记可用 `./media launch verify-note "$PROJECT"` 只读核对标题、正文、话题、图片张数和 AI 声明，图片顺序另核。

只有指定单款、缺规格 ID、未绑定且全部下架的原编辑页，才可预检 `./media launch product images --project "$PROJECT" --id "$ID"`，再加 --execute 一次。仅换主图和详情图及清空旧描述，保留规格不动。imagesReview 仅供审图，不生成可售规格或笔记依据。用原 ID 和项目再次 inspect 可只读复核 imagesVerified。不要重放。

### 图形界面

进入「铺货」下方的「千帆商品编辑」，输入千帆商品 ID 或货号搜索，也可以直接选择归档文件夹。查看编号缩略图，逐个指定规格图，点击「预检」。检查张数和货号后点击「替换图片并清空描述」，在确认框中选择「开始替换」。仅需核对时停在预检。完成后在 Safari 人工审核，工具不会提交商品。

### 商品绑定

已绑定商品直接选择文件夹，自动按 product.json 核对商品、主图、详情图和规格图，停在预检。首次绑定先选择商品和文件夹，逐项确认规格图后点「保存绑定」。成图发生变化后，请重新读取规格、核对选图，再点「更新绑定」。仅允许同一商品更新。首次需有 source-specs-001.txt 中的标准 1688 链接和货号。绑定只写本地，不能证明首次选择的图片颜色正确。

```sh
./media product bind --project "$PROJECT" --id "$ID" --sku '红色=main-001.png' --sku '黑色=main-002.png'
./media product fill --project "$PROJECT"
python3 -B Tests/product-binding.py ./media
```

仅明确重新核对同一商品后使用 bind --replace。fill 默认预检，显式 --execute 才编辑页面，不提交。搜索结果不完整、重号或账号过期时停止。过期页面不自动刷新，请先保留未提交内容。

### 千帆单标签复用

列表搜索和进入目标编辑页共用同一标签。已按 ID 或货号核对的商品，再次按同一 ID 调用时优先使用原编辑页，校验店铺、页面 ID、各规格上架开关状态、标题、价格库存和预检快照。回执 reusedEditor 为 true 表示复用。过期的后台列表不影响已核验且有效的编辑页。当前页失效、已有其他待审核商品或原页已修改时停下。不要重复执行换图。

## 规格开关与小红书声明

从 0.1.27 起，采集回执的 skippedColors 和 manifest.json 的 skipped_colors 标出缺原图或仅有缩略图的规格。核对原图及千帆的完整规格，在绑定时指定跳过项。后续填图会自动跳过并报告这些规格。库存为零或上传区隐藏均不足以判定缺图。全部缺图时停止。已知 ID 且尚未绑定时可用 product inspect --id "$ID" --project "$PROJECT" 只读核对现有编辑页的标题与货号。

用 product bind 为每个有图规格传 --sku，为每个跳过项传 --skip-sku '规格原名'，两项均可重复。两组须无重叠且覆盖全部规格，至少保留一张对应图。product.json 的 skipped_specs 在旧档中默认为空。product fill 预检只读，核对 plannedEnabledSpecs 与 skippedSpecs。仅执行时按需开启「添加规格图」，只给有图项换图，清空描述，逐行开启有图项并关闭跳过项。回读 enabledSpecs 须与计划相同，价格和库存须保持不变。遇到缺行、状态不明确或回读不一致则中止，不自动重跑。不提交商品，不点击列表上架。

「内容分发 → 通用设置」可勾选「笔记含AI合成内容（仅小红书）」。普通手动任务默认关闭，切换项目或清空时重置。勾选后图文、视频都在小红书内容设置中选择声明并回读，不能确认时保留草稿。CLI 8 的 distribute 支持 --declare-ai，需要至少一个小红书目标，其他平台忽略该声明。STATIQ 技能对小红书自动附加该选项，预检看 aiDeclarationTargets，执行后看 results 的 aiDeclarationVerified。声明与原创开关、文案及发布操作分开。

### 详情图检查

采集时只排除已加载完成、原始宽高均为 1 像素、带 usemap 的阿里图片库热区图。如果有候选原图地址则保留检查。其他图片必须全部加载，且至少有一张有效详情图。检查失败时显示首个异常元素的序号、尺寸和原因。

## 单独铺货

从 0.1.26 开始，完整上新仍用 `--submit` 保存并铺货。单独铺货仅供明确指定时使用，归档失败不自动改走此路径。预检三个模式都应返回 `submitted=false` 和各自的 action、archiveRequested。

当 `--cli launch info` 返回 `stockSubmitOnly=true`，可用 `--cli launch stock "$URL" --submit-only` 预检。加 `--execute` 后只执行单店铺货。与 `--submit` 互斥。保留商品查重、提交记录、Safari 第二账号、商品 ID、小红书 STATIQ的店唯一勾选及成功提示核对。工具点击商品页「立即铺货」，按需勾选店铺，再点击「立即铺货（单店）」。此模式不滚动或保存详情图。成功时返回 `status=submitted`、`submitted=true`、`archiveRequested=false`。后续单独保存网页时仅用 `stock "$URL" --execute`。状态未知或已有提交记录禁止再次提交。

## AI 上新脚本

「脚本」只读展示应用能力。AI 通过应用内的 `Tool --cli launch` 调用，使用当前应用的版本和资源。构建机的 /usr/bin/python3 需要 beautifulsoup4、soupsieve、typing_extensions，构建时一起复制模块与许可。运行脚本需要可用的 /usr/bin/python3（3.9 或更高），不依赖外部技能目录。

- info 检查入口和版本。archive 管理查重、编号、来源文件、归档与校验。collect 仅读本地网页归档。两个命令沿用文本回执，其余使用 JSON。
- stock 提交前按商品编号查重，已归档返回 reused。收到归档后提取图片与参数。回执不明确时保留现场，不重复提交。
- 1688 打开商品时等待目标页面就绪，遇到登录、安全验证或商品变化时停止。提交操作不自动重试。
- product inspect --project DIR --wait-new 仅用于未绑定新品。刷新店铺已下架列表，确认文档更新、完整列表稳定后，同时匹配来源货号和 A# 加完整 1688 商品编号。仅在零匹配时依次等待 15、30、60 秒再刷新，最多四轮。重复命中、分页不全、账号异常或存在编辑页时停止。首次绑定核对标题和全部规格，平台货号写入 article_number，若与供应商不同另记 supplier_article，保留原始来源。已有绑定仍按千帆 ID 定位。bind 绑定商品与规格，fill 核对后换图并开启规格，仅在成功后返回 reviewToken。
- distribute 对小红书目标自动要求 AI 声明核验。product return --id ID --review-token TOKEN 只激活原待审标签。刷新、切换账号、已提交或快照不符时停止，不重新打开。
- 测试使用 `node --test Tests/*.cjs` 与 `python3 -B -m unittest discover -s Automation`。对实际安装包再运行 Tests/cli.py、Tests/product-binding.py 及只读预检。
