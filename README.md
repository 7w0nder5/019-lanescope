# LaneScope · PAM4 高速串行链路实验台

**[打开实验台 ↗](https://7w0nder5.github.io/019-lanescope/)**　[v1.0.0 离线包](https://github.com/7w0nder5/019-lanescope/releases/tag/v1.0.0)　[七组实验](docs/manual.md)　[结果与复算](docs/results.md)　[English](README.en.md)

打开眼图，先看图下的「错误位」。默认实验用 370 mm 仿真背板传输一帧 8,192 位的载荷。直接对 ADC 输出判决，错了 **1,405** 位。前馈均衡（FFE）把错误减到 **33** 位，再加判决反馈（DFE），剩 **11** 位。

[![26.5625 GBd PAM4 眼图。左侧是 ADC 输出，右侧是同一帧经过 FFE 与 DFE 后的判决前电平](docs/overview.png)](https://7w0nder5.github.io/019-lanescope/#eye)

## 单乘法器均衡器与串口回读

[流式均衡器只用一个乘法器](fpga/README.md)。上一符号还在累加反馈时，乘法器已经开始处理下一符号的前馈项。这样，接收新符号的间隔从 10 拍缩到 6 拍，多用了 30 个逻辑单元。布线后的频率估计从 21.63 降到 19.98 MHz，仍高于 12 MHz 目标。两轮仿真各核对 167,963 条输出，也测了暂停和复位。位流已生成，尚未上板。

在[串口错帧回放](https://7w0nder5.github.io/019-lanescope/telemetry.html)里选「插入 E5」，再取消判决核对。序号 1 会重新出现。插入的 `E5` 把末尾的 `23` 挤出了 24 字节的读取窗口，校验字段也从 `DE 23` 变成 `A7 DE`。前 24 字节仍能通过 CRC，包里记录的 Gray 判决却与 Q8 电平对不上。

完整解码器会核对这两个字段。在 32 组仿真流、211,712 次单点注错中，它没有误收改写的记录，每次都找回了下一个完整包。[注错记录](fpga/transport.json) · [离线实验](docs/telemetry.html)

逐个回读判决要传 4,104 字节。只查误码、饱和和首次异常时，[24 字节诊断帧](fpga/summary.md)就够了，下一轮训练结束前就能发完。新版还在这 24 字节里放下了包序号、独立传输校验和全载荷 CRC-32。均衡器不变，按 12 MHz 折算，TX 仿真帧间隔从 42.235 ms 缩短到 1.024 ms。要查每个判决仍用逐码模式。运行 `python -B fpga/summary.py` 可用合成向量复核。

## 换一条通道再测

[沿用原系数和重新训练](fpga/transfer.json)各跑一次。15 条目标路径各用 4 个种子，得到 60 对仿真载荷。沿用源路径系数共错 682 位，重训后共错 648 位，逐帧检查却有 24 帧重训后错得更多。用 `python -B fpga/stream.py` 运行无需下载数据的 RTL 回归。

[插损模型](fpga/channels.json)用 IEEE 802.3 公开的 17 条直通路径做了另一组对照。每条路径各取 1,000 个低频点拟合，留出 1,000 个高频点检验。加入 √f 项后，16 条线缆直通路径的 RMSE 中位数从 3.648 降至 0.356 dB。背板最大绝对误差却从 3.420 升至 4.414 dB。插损来自公开测量，接收端误码来自仿真。

### 走线从 370 mm 加长到 600 mm

运行 `node --test tests/feedback-crossover.test.mjs`，终端会打印[六种线长的对比表](tests/feedback-crossover.test.mjs)。

8,192 位载荷与速率都保持不变。370 mm 时加反馈比单用 FFE 少错 22 位。把「走线长度」改成 600 mm，单用 FFE 错 1,418 位，加反馈错 1,513 位，反而多错 95 位。表中末列用已知的前序发送符号作反馈，只用于诊断。

回到 370 mm 这一行，假定验收门槛是误码率 **0.001**。反馈支路每次都读正确历史时，错误降到 7 位，BER 为 0.0008545。换回接收机自己的判决，11 位对应的 BER 是 0.001343，越过了门槛。

打开 [逐符号判决](https://7w0nder5.github.io/019-lanescope/#trace) 查看第一次出错的位置，再打开 [突发传播](https://7w0nder5.github.io/019-lanescope/#bursts) 对照两条错误序列。这里的门槛用于教学。要推断长期表现，还要考虑有限样本与错误相关性。

## 读图与复算

[网页版](https://7w0nder5.github.io/019-lanescope/)和 `main` 的 `docs/index.html` 有 **58 个双语页面、47 组预设**。离线使用新版时，解压[当前源码](https://github.com/7w0nder5/019-lanescope/archive/refs/heads/main.zip)并打开 `docs/index.html`。v1.0.0 压缩包保留发布时的 56 个页面。

眼图上方按接收路径切换，错误位数、眼高和下方表格同步更新。蓝色标尺给出 0 UI 处的正眼高。点「原始分箱」关闭平滑和轨迹叠加，可直接读出每个分箱的计数。

点右侧实验名选择预设，手机先点「调参」。按 `/` 输入中英文名称或编号，按 ↑ ↓ 选择，回车打开。点图锁定光标，保存对照后再调参。可以直接分享[短距跳线的接收机对比](https://7w0nder5.github.io/019-lanescope/#jump/compare)或[通道 50895 的第一份载荷](https://7w0nder5.github.io/019-lanescope/#replay?channel=50895&replica=0)。手调参数请导出项目文件，外部网络文件单独保存。

| 分析对象 | 演示入口 | 核对依据 |
| --- | --- | --- |
| 阻抗突变的位置 | [时域反射](https://7w0nder5.github.io/019-lanescope/#tdr) · [定位](https://7w0nder5.github.io/019-lanescope/#locate) | [RLGC 与 ngspice](docs/channel.md) |
| 高频补偿和噪声提升 | [CTLE](https://7w0nder5.github.io/019-lanescope/#ctle) · [噪声预算](https://7w0nder5.github.io/019-lanescope/#noise) | [波形生成](src/physical.mjs) |
| 时钟恢复带宽 | [时钟恢复](https://7w0nder5.github.io/019-lanescope/#timing) · [抖动容限](https://7w0nder5.github.io/019-lanescope/#scan) | [采样环路](src/clock.mjs) |
| 抽头数量与载荷误码 | [训练收敛](https://7w0nder5.github.io/019-lanescope/#convergence) · [留出调优](https://7w0nder5.github.io/019-lanescope/#optimize) | [结构选择](src/analysis.mjs) |
| 最优序列与逐位判决 | [Viterbi 与 BCJR](https://7w0nder5.github.io/019-lanescope/#sequence) · [软信息](https://7w0nder5.github.io/019-lanescope/#posteriors) | [穷举短序列验证](tests/trellis.test.mjs) |
| 帧内倍率校准 | [软信息校准](https://7w0nder5.github.io/019-lanescope/#calibration) · 默认算例从 1.99076 降到 1.99046 bit/UI | [分段验证与两位回溯](docs/methods.md) |
| 跨帧倍率迁移 | [通道 705](https://7w0nder5.github.io/019-lanescope/#transfer?channel=705) · [通道 628](https://7w0nder5.github.io/019-lanescope/#transfer?channel=628) | [跨帧复算与配对区间](docs/transfer.md) |
| 突发错误与交织 | [链路纠错](https://7w0nder5.github.io/019-lanescope/#coding) · [交织](https://7w0nder5.github.io/019-lanescope/#interleave) | [RS(544,514) 和边界](docs/fec.md) |
| 导入实测网络 | [实测回放](https://7w0nder5.github.io/019-lanescope/#field) · [夹具去嵌](https://7w0nder5.github.io/019-lanescope/#fixture) | [原始数据与端口表](docs/measurements.md) |
| 定点判决偏差 | [定点误差](https://7w0nder5.github.io/019-lanescope/#arithmetic) · [链路与 RTL 联合仿真](https://7w0nder5.github.io/019-lanescope/#cosim) | [SystemVerilog](rtl/lanescope_pam4_equalizer.sv) · [验证范围](docs/hardware.md) |
| 限幅帧的误码差 | [12 位与 14 位](https://7w0nder5.github.io/019-lanescope/#pairs) · [换成 10 位](https://7w0nder5.github.io/019-lanescope/#pairs?formatA=12&formatB=10) | [逐帧原始计数](validation/precision/precision.csv.gz) |
| 系数小数位选型 | [六种量程](https://7w0nder5.github.io/019-lanescope/#precision) | [逐周期对照与留出检验](docs/precision.md) |

## 研究结果

### 通道 705 的五处误判

在[模拟通道 705](https://7w0nder5.github.io/019-lanescope/#transfer?channel=705) 的第二帧，放大软判决的置信度后仍错 5 位。点「贡献累积」，能看到这 5 个错误位对信息率的贡献为 −0.095111 bit/UI。其余 4,091 位合起来只挽回 0.000568 bit/UI。

在 256 条通道上选择缩放策略，再用 512 条留出通道复核。相对不缩放，平均 GMI 增加 0.004847 bit/UI，111 条通道退步。与直接沿用首帧倍率相比，差值区间包含零。[逐通道记录](validation/transfer.json) · [方法与边界](docs/transfer.md) · `node tools/lab.mjs transfer 705`

### 单后游标模型的反馈历史

[模型 11949](https://7w0nder5.github.io/019-lanescope/#markov) 是一个单后游标例子。理想反馈 BER 为 0.0002948，实际反馈稳态 BER 为 0.001178。一次突发开始后，延续到第八个符号的概率约为 **13.34%**。这个例子的参数与页首背板实验独立。

[十小时主测](https://7w0nder5.github.io/019-lanescope/#endurance) 对每组参数分别求稳态解和再生周期解。五小时对照使用另一段种子区间，两次计时存在交叠。分钟记录、分档计数和保存实例可用 JS 和 Python 复算。[计算推导](docs/methods.md) · [审计结果](validation/audit.json)

### 在 131,072 条模拟通道上重放同一批数据

[配对实验](https://7w0nder5.github.io/019-lanescope/#study) 按速率、长度、CTLE、ADC 和抖动分为 128 层。每条通道发送两个独立载荷，九条接收路径共享输入。每条路径累计 1,073,741,824 位，统计区间以通道为单位。点击 [逐条复算](https://7w0nder5.github.io/019-lanescope/#replay)，输入编号 `27`，选载荷 `0`，可将该组参数送回实时工作台。

打开[反馈前后误码差](https://7w0nder5.github.io/019-lanescope/#contrast)，把误码减少和增加的通道分开统计。DFE 在 56,277 条通道上减少了错误，在 26,358 条上增加了错误。把两次载荷按通道合并，改善组少错 953,500 位，变差组多错 1,112,345 位。变差的通道更少，合计新增的错误却更多。

[![按插损分组比较接收路径](docs/media/study-zh-1440.png)](https://7w0nder5.github.io/019-lanescope/#study)

Python、SciPy 与 C++ 从通道编号重新生成全部 262,144 帧。4,194,304 个统计字段中，唯一差异是通道 50895 第 0 帧的 Viterbi 误码数。精确整数运算确认两条路径同为最优。[改变一个观测值](https://7w0nder5.github.io/019-lanescope/#tie)，看两条路径如何分出高低。[原始差异](validation/population/summary.json) · [逐符号证明](validation/population/exact.py)

### 16 位抽头的量程与精度

同一份 RTL 只改系数的小数位数，六种格式合计核对 **4,252,397,856 个时钟周期**。在一半通道上，12 位小数的总错误位数最少。换到另一半通道，12 位比默认的 14 位少错 1,355,408 位。按限幅情况分组后，差别几乎都落在默认格式至少有一个抽头被限幅的帧里。12 位和 10 位只差 157 位，分层区间包含零。

[切换选型集与留出集](https://7w0nder5.github.io/019-lanescope/#precision) · [硬件实验设计](docs/precision.md) · [原始记录](validation/precision/precision.csv.gz) · [配对区间](validation/precision/comparison.json)

## 本地复现

Node.js 22 及以上，无需安装 npm 依赖。输出目录名要用新名字。

```sh
node tools/lab.mjs run backplane --coded --tune --out first
node tools/lab.mjs capture first/capture.lsc
node tools/lab.mjs model 11949
node tools/lab.mjs trial 27 0
npm test
node tools/build.mjs
node validation/audit.mjs
node validation/paired/audit.mjs
node validation/precision/audit.mjs
node tools/check.mjs
```

[命令与数据格式](docs/formats.md) · [实验参数](src/settings.mjs) · [全部预设读数](examples/results.csv) · [独立验证步骤](docs/validation.md) · [自动检查](https://github.com/7w0nder5/019-lanescope/actions)

本项目面向电子科学与技术教学。外部数据是公开测量的散射参数，发送载荷和接收机由软件模拟。RTL 完成仿真、部分性质的形式验证与综合检查。实际器件时序、功耗、实物误码率及协议合规需要独立的硬件测试。
