# 复现与审计

[结果与解释](results.md) · [数学方法](methods.md) · [数据来源](measurements.md) · [自动检查](../.github/workflows/verify.yml)

有两种复现目标。要检查已经发布的结论，使用归档复核命令。要得到新的性能、耗时和实验数据，请在独立的工作副本运行长测，保留原始记录以便比较。所有命令从项目根目录执行。

## 1　只读检查和前端构建

Node.js 22 或以上，无第三方 npm 依赖。`build` 会重建 `docs/index.html`。浏览器单文件包含样式、主线程和分析 Worker，以及已核验的汇总数据。构建时不会读取网络。

```sh
node tools/examples.mjs --check
npm test
node validation/audit.mjs
node validation/paired/audit.mjs
node validation/precision/audit.mjs
node --test tests/transfer.test.mjs
node tools/build.mjs
node tools/check.mjs
```

测试覆盖物理计算、误码统计、软判决、纠错、夹具、硬件模型、文件和交互数据结构。`tools/check.mjs` 核对源文件与归档摘要、末次计数、分层均值、软硬件记录和浏览器所测 HTML 的 SHA-256。GitHub Actions 在 Linux、Windows 和 macOS 运行检查，Linux 还编译求解器并做一秒启动测试。持续集成复查已发布的长测记录。

要逐条重算[跨帧校准](transfer.md)的 768 条模拟通道，运行 `node validation/transfer.mjs`。默认只读，逐帧重建 1,536 次发送，核对倍率、GMI 和 Brier 分数。日常测试只重算代表通道，另对整个归档核对摘要、分层区间和结论。

## 2　十小时主测与五小时对照

[主测配置](../validation/ten-hours/config.json) · [主测末帧](../validation/ten-hours/result.json) · [对照配置](../validation/continuous/config.json) · [对照末帧](../validation/continuous/result.json) · [审计汇总](../validation/audit.json)

[求解器](../validation/chain.cpp) 使用 C++17、双精度、标准库和单调时钟。编译时不启用 fast-math。下列示例使用类 Unix 路径与 g++，Windows 使用相应的 `.exe` 路径。归档机器以静态链接构建。

```sh
mkdir -p out
g++ -std=c++17 -O3 -Wall -Wextra -pthread validation/chain.cpp -o out/dfe
./out/dfe case 11949
node validation/endurance.mjs out/dfe out/short 61 2 2600000000
node validation/endurance.mjs out/dfe out/control 18001 6 19000000
node validation/endurance.mjs out/dfe out/main 36001 6 100000000000
```

最后两个命令分别运行 5 小时加 1 秒、10 小时加 1 秒。整分钟落盘，最后一秒用于单独保存末帧。发布时两次运行有时间交叠，种子范围互不相交。时间预算固定，实际完成数量随硬件和系统负载变化。

- 每个工作线程 j 从 `start + j` 开始，按线程数跨步。每批 128 个模型。每个模型独立生成主抽头、后游标、噪声、偏移和三个判决门限。
- 每组参数都检查转移概率、概率质量、稳态残差、稳态和再生结果的一致性，以及位错与符号错的关系。原始记录按后游标以 0.1 宽度分成 10 档。
- `minutes.jsonl` 包含时间、CPU 时间和每线程累计记录。每个线程保留最新模型、实际与理想 BER 比值最大的模型、平均突发最长的模型。后两项可以跨分钟重复。
- `validation/audit.mjs` 核验分钟顺序、累计量、线程步幅、分档守恒、源文件摘要与全部保存的示例。独立 Python 复算另加 32,768 个种子，包括反馈系数为实际后游标 90% 的情况。
- 归档保留分档和代表实例，无法由累计量恢复全部独立求解结果。若要检查任一已处理的种子，使用 `case` 或 `node tools/lab.mjs model SEED`。CPU 时间不等于真实经过时间。

在新的工作副本把两次同配置运行各自的 `config.json`、`minutes.jsonl`、`result.json` 放到 `validation/continuous` 与 `validation/ten-hours`，再运行下列命令。默认不重写汇总，追加 `--save` 才会保存新结果。`--partial` 只检查进行中的分钟记录。

```sh
node validation/audit.mjs
python validation/reference.py
```

## 3　配对实验

[实验函数](../validation/paired/experiment.mjs) · [列名与摘要](../validation/paired/record.json) · [原始行](../validation/paired/paired.csv.gz) · [分层统计](../validation/paired/summary.json)

每层 1,024 条通道，每条通道两次独立激励，每次 4,096 位。控制因子为四档速率、四个长度区间、两档 CTLE、两种 ADC 位宽与两档抖动。其余参数从代码标明的区间确定性生成。全部通道使用独立等概率符号、512 个训练符号和固定时钟。通道编号除以 128 的余数就是分层编号。

| 因子 | 对应位 | 水平 |
| --- | --- | --- |
| 符号率 | 0、1 | 10.3125、20、26.5625、53.125 GBd |
| 走线长度 | 2、3 | 从 60、160、260、360 mm 起，每档包含 100 种整数长度 |
| CTLE 提升 | 4 | 0–5 或 7–12 dB |
| ADC 位宽 | 5 | 5 或 8 位 |
| 随机抖动 RMS | 6 | 0.003–0.022 或 0.025–0.065 UI |

每条数据的 `id`、`replica`、`seed` 标识通道与载荷。`milliDb` 是奈奎斯特插损乘 1,000 并四舍五入。`clips` 是削顶样本数。接下来 9 列是各路径的错误位数。`longest` 是 DFE 最长连续错误符号数，`limited` 是硬件系数量程溢出的项数。`oracle` 在反馈支路读取真实历史，体现该项假设的影响。

```sh
node tools/lab.mjs trial 27 0
node validation/paired/run.mjs smoke
node validation/paired/audit.mjs
python validation/paired/summary.py
```

常规审计逐行检查所有字段、行序、同通道插损、合法计数与汇总，隔 8,191 行重新运行接收机并补上最后一行。`node validation/paired/audit.mjs --full` 会重算每一行，运行时间较长。以下命令重新生成整套数据，目录需是新目录或具有相同配置与源码摘要的未完结目录。

```sh
node validation/paired/run.mjs out/repeat 5
python validation/paired/summary.py out/repeat --save
```

生成器先校验全部参数，再以每批 128 条通道运行一次正序和一次反序。两次结果逐行完全一致才写入该批次。完成时复核每批摘要并归并。逆序结果用于一致性检查，统计样本数只算一次。旧版开发试跑在发现上升时间越界后作废，归档采用下限 0.22 UI，从首条重新计算。

### 从通道编号独立重建

另有一条不调用 JavaScript 的 [Python 复算路径](../validation/population/population.py)。只需传入本地编译的[数值库](../validation/population/receiver.cpp)和原始行归档。以下命令在根目录下执行，先建立 `out` 目录。Windows 使用 MinGW 构建。

```sh
g++ -std=c++17 -O3 -Wall -Wextra -Wpedantic -shared -static validation/population/receiver.cpp -o out/receiver.dll
python validation/population/population.py out/receiver.dll --workers 2 --frames 256
python validation/population/review.py out/independent.json --rebuild out/receiver.dll --workers 4
```

Linux 可使用 `g++ -std=c++17 -O3 -shared -fPIC validation/population/receiver.cpp -o out/receiver.so`，将 Python 命令中的库路径改为 `out/receiver.so`。仅加载自己从本仓库源代码构建的动态库。输出文件名必须未占用。

1. 根据整型编号和载荷序号独立重建通道参数、训练与载荷、噪声、抖动和串扰源。程序不会读取物理链路的 JS 波形或接收机权重。
2. SciPy 做卷积，NumPy 扫描 65 个前端采样相位，用 SVD 最小二乘法拟合抽头。RLS 用整批指数加权的正规化最小二乘复核，包含按遗忘因子衰减的初始精度项。
3. C++ 用定点整数或浮点数逐符号判决。序列路径按目标状态枚举前驱，用平方距离做 Viterbi，用归一化线性概率做 BCJR。JS 在对数域计算 BCJR。
4. 每个重建样本有 16 个字段，包含 9 个接收路径的错误位总数。把结果与原行比较并按同一 CSV 列序重建摘要。这里验证的是逐帧统计字段。另一个 64 条链路的 DSP 对照直接比较样点和判决。

### 唯一不同的字段

同一个独立接收机分别用 [4 个进程](../validation/population/summary.json)、[2 个进程](../validation/population/repeat.json)和 [3 个进程](../validation/population/third.json)从头重算。三次重建的 CSV 摘要、每列合计与差异位置一致。统计分析只使用原始配对样本。两进程运行期间增加了绘图所需的局部代价表，旧进程未通过对新证明文件的结构检查。冻结证明代码后重核该次原始记录通过，三进程运行也通过了端到端检查。

[独立结果](../validation/population/summary.json) 记录两份不同的 CSV 摘要。原始 `population.py` 逐字段严格比较，遇到任何差异都会在写完报告后返回非零状态。`review.py` 先保留这份结果，再单独核对差异。它只接受完全一致的重建，或者下述已证明的同分情形。其他差异仍会中止。对已归档的结果，运行下面的命令即可，无需安装科学计算库。

```sh
python validation/population/review.py
node tools/lab.mjs trial 50895 0
python validation/population/exact.py 50895 0 --check
```

帧 101790 的 Viterbi 错误位数在 JavaScript 中为 1,064，在 C++ 中为 1,062。`trace.py` 在临时目录为 C++ 回溯循环增加观测点。`python validation/population/trace.py` 重新编译并报告本机路径摘要，需要 g++、NumPy 与 SciPy。两端的 2,816 个发送符号和 ADC 码完全一致。两条回溯路径共用 2,046 个判决，仅在从零开始的 1475 和 1476 两个位置交换 ±1。

[精确验证](../validation/population/exact.py) 把 ADC 理想码心写成满幅值乘奇数再除以 32。满幅与正则化参数按执行时的二进制浮点输入精确转为分数。用 509 行训练数据求解九元正则化方程，将抽头通分，以整数累加平方距离，在每个状态保留所有同分前驱。回溯得到且仅得到两条全局最优路径，逐符号匹配实际实现。证明范围是给定 ADC 码和该均衡目标下的离散序列检测。

在 1475–1478 四处，均衡后的观测相同，两条路径预测值的顺序循环移位。加到最后一个符号，代价差精确归零。`review.py` 用这一个差异从归档行还原第二份 CSV 摘要，再核对整表各列之和。可以在[等距路径](https://7w0nder5.github.io/019-lanescope/#tie)中改变单个观测，只重新比较这两条路径。其他平台的浮点约简次序可能改变同分路径的选择。

## 4　外部求解器

[系数量程实验](precision.md) 说明如何使用 Yosys CXXRTL 对六种小数位配置进行全量逐周期仿真，并用互斥的通道集合选型与检验。

| 内容 | 已用工具与范围 | 入口 |
| --- | --- | --- |
| 数字链路 | NumPy、SciPy 独立计算 64 条链路。复用激励与定时扰动 | `python validation/dsp/verify.py` |
| 分布参数 | Python 复数参考与 ngspice 1,024 节电路 | [复算命令](channel.md) |
| 四端口转换 | scikit-rf 在 77 个文件上逐复数对照 | [数据与命令](measurements.md) |
| 夹具去嵌 | scikit-rf 级联、去嵌、回代、条件数 | `node validation/fixture/run.mjs` |
| 纠错 | Python 多项式基运算，与 JS 对照校验符号、综合式、状态、位置与数据 | `node validation/fec/verify.mjs` |
| 硬件 | Icarus Verilog、Python、Yosys 有界验证与归纳、综合 | [命令与环境](hardware.md) |
| 端到端定点路径 | Icarus Verilog 加 Python，对 47 个预设及 17 条公开通道回放做握手和载荷比较 | `python validation/cosim/verify.py --archives out` |

参考运行使用 Python 3.12.12，数值环境使用 NumPy 2.5.3、SciPy 1.18.1，射频环境使用 scikit-rf 2.3.0。具体版本按各项原始记录核对。夹具与 FEC 命令会重新写入其目录中的记录，请在副本内运行。FEC 入口从 PATH 调用 `python`。

`validation/cosim/verify.py` 接受与硬件验证相同的 `LANESCOPE_IVERILOG` 和 `LANESCOPE_VVP` 路径。省略 `--archives` 时只跑内建预设。脚本从浮点系数与采样值独立量化，注入暂停并保持输入，比较每个有效输出、符号错误计数、比特错误计数与饱和次数。使用 `--save` 要求原始测量 ZIP 齐全。

## 5　浏览器与发布包

[交互结果](../validation/browser/flows.json) · [逐页检查](../validation/browser/results.json) · [全组合数据检查](../validation/browser/matrix.json)

`validation/browser/matrix.mjs` 在 Node 中遍历全部预设与页面，验证图形数组与 CSV。独立的浏览器检查使用 Windows 上的 Microsoft Edge 和 Python Playwright。每次创建隔离会话并禁用网络，不使用个人浏览数据。下列命令使用已存在的 `out` 目录，后两项都可单独运行。

```sh
node validation/browser/matrix.mjs
python validation/browser/sweep.py --shots out/shots
python validation/browser/flows.py --archives out
python tools/cover.py --out out/overview.png
python tools/package.py out
```

逐页检查的两个视口为 1440 × 990 和 390 × 844，分别覆盖中英文，检查每个图表标签、光标、空画布、核心布局宽度与网络请求。交互测试用真实下载内容核对网页与 CLI。`--archives` 选项增加两份真实 S4P 文件的导入测试。

发布包采用 [显式清单](../tools/distribution.txt)。打包程序在临时目录解压、逐文件核对，再从解压内容重新构建并运行归档检查。`MANIFEST.sha256` 包含除清单自身之外的所有文件。发布附件另有整个 ZIP 的 SHA-256。包内没有系统依赖、原始外部测量文件或本地编译器。
