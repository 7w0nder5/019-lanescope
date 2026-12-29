# LaneScope · iCEBreaker v1.0e · PAM4 均衡器

**离线实现，未烧录、未上板。** [实现记录](implementation.json)包含输入文件摘要、串口帧与位流摘要。器件为 iCE40UP5K-SG48，时钟 12 MHz。按 [IceStorm 的参考约束](https://github.com/YosysHQ/icestorm/blob/main/examples/icebreaker/icebreaker.pcf)只接入 CLK 35 和 TX 9。板卡版本和接线必须先与实物核对。

从 IEEE 802.3 公开 TE 背板四端口测量生成模拟 ADC 样本。先输入 1,024 个训练符号，再发送前 1,024 个载荷符号的结果。每条 32 位，位 22 为饱和标记，位 21–20 为误码数，位 19–18 为 Gray 判决，位 17–0 为带符号 Q8 均衡值。

## 如何在一个乘法器上重叠两个符号

[流式核心](folded_equalizer.sv)从回放 ROM 独立出来。输入在 `in_valid && in_ready` 时锁存 Q8 样本、参考 Gray 码和六个 Q14 系数，输出在 `out_valid && out_ready` 时提交。复位清空历史和在途事务。下游暂停时保留输出，同时冻结乘积、累加器和两个在途符号。没有输入的槽位不更新历史。

| 推进边沿 | 当前符号 | 上一符号 |
| --- | --- | --- |
| 0、1 | 选第 1、2 个 FFE 操作数 | 累加器减去两个反馈项 |
| 2 | 首个乘积装入累加器 | 舍入到 Q8，半步向远离零的方向取整 |
| 3 | 读取最老样本后更新历史 | 提交判决，更新反馈历史 |
| 4、5 | 依次选两个已提交判决 | — |

输入握手后第 9 个推进边沿提交输出。两次启动最短间隔为 6 拍。先提交判决，再用它计算下一符号的反馈项，避免读取旧历史。该结构保留一个乘法器。在同一时钟、器件与种子下比较[上一版](https://github.com/7w0nder5/019-lanescope/tree/ffd1df820fa6361d67fdcf5b840979afd271c898/fpga)。

| 结构 | 布线估计 | LC / 5,280 | 4 Kbit RAM | 12 MHz 连续运算 |
| --- | ---: | ---: | ---: | ---: |
| 串行 10 拍 | 21.63 MHz | 1,505 | 17 | 1.2 Msymbol/s |
| 重叠 6 拍 | 19.98 MHz | 1,535 | 17 | 2.0 Msymbol/s |

每帧仍传 4,104 字节。1 Mbaud、8N1 下仅传输就至少需要 41.04 ms，串口仍决定整帧回读速度。20 GBd 属于通道仿真，不能用来描述这块板卡。

要连续核对重复回放，另有[24 字节诊断顶层](summary.md)。它在下一轮训练时回传计数和校验值，使用不同帧头，不改变本页的逐码协议。See [diagnostic replay](summary.md) for the paired build and UART timing checks.

**Stream protocol.** One multiplier starts a symbol every six advancing edges under continuous load. Latency is nine advancing edges. Capture the sample, reference and coefficients on the input handshake. An output stall freezes the datapath, and synchronous reset discards both pending symbols. The decision commits before the next symbol selects its feedback operands. At 12 MHz the compute rate rises from 1.2 to 2.0 Msymbol/s at a cost of 30 extra logic cells and lower clock margin. UART alone takes at least 41.04 ms per frame. No physical board measurements were taken.

## 换一条路径，抽头要重训吗 / Tap transfer

用 [IEEE 802.3 数据及端口映射](../docs/measurements.md)和[归档 SHA-256](../validation/measurements/results.json)重建通道。用 4 个固定种子分别在 P1TX1_P2RX1 训练一份系数，同种子下把这份系数移到另外 15 条直通路径。每次与目标路径重新训练的版本对照，两者共用同一组模拟 ADC 输入，使用 4 FFE、2 DFE、Q14 系数。通道设置中的 11/6 属于仿真工作台，硬件模型固定为 4/2。每帧先送 1,024 个训练符号，延迟 1 个符号的 QR 拟合用其中 1,023 行，随后只统计 4,096 个载荷符号。

[60 对结果](transfer.json)每种策略各 491,520 位。迁移系数错 682 位，逐路径训练错 648 位。重训在 28 帧改善、8 帧持平、24 帧变差。同一线缆的路径共享环境，同一随机种子的输入也相关，不能把 60 帧视作 60 次独立硬件实验。

Run `python -B fpga/stream.py` for integer boundary tests, or add `--archives archives` for the full comparison (Python 3.11+, Node 22/24, Icarus Verilog 12/13). On Ubuntu install Icarus with `sudo apt-get install iverilog`. Reuse the two original ZIPs described below. No raw S4P files are redistributed.

Four seeds × 15 destination paths give 60 paired payloads. Fitting 4 FFE and 2 DFE coefficients locally saved 34 simulated bit errors in aggregate, with mixed outcomes across frames. The source path and the TE board are excluded from this score. Measured S-parameters drive a simulated receiver.

The RTL suite replays the first seed only. It checks 17 local and 15 transferred streams of 5,120 symbols each, plus 4,123 directed and random transactions. Each run checks 167,963 outputs, with and without randomized backpressure. A separate reset sequence flushes 18 in-flight transactions. The scoreboard checks output contents, latency, ordering and stalls. The board wrapper compares 2,048 symbols with the parallel RTL, then checks the serialized payload in RTL and synthesized functional simulation without routing delays.

## 背板与线缆的测量对照 / Measured insertion loss

从[通道来源表](../docs/measurements.md)下载两个原始 ZIP，文件名不变，放入仓库根目录下的 `archives/`。位流只需要 TE 文件。用 `python -B fpga/channels.py archives` 复核全部 [17 条路径](channels.json)。两份 ZIP 都按已记录的 SHA-256 校验。没有重新分发原始网络。

每条路径在 0.01–10 GHz 的 1,000 个点独立拟合，随后固定参数，在 10.01–20 GHz 的另外 1,000 个点计算插损残差。两段间隔都是 10 MHz。基准为 kf，二项模型为 a√f + bf，频率单位为 GHz，无截距，普通最小二乘。误差定义为模型减去差模 S21 插损，单位 dB。16 条线缆直通路径的逐路径 RMSE 中位数由 3.648319 降至 0.355627 dB。背板 RMSE 从 2.438990 降至 1.812844 dB，但最大绝对误差从 3.419510 升至 4.413578 dB，后者出现在 18.99 GHz。平滑拟合无法充分描述局部起伏。

Download the two original ZIPs listed in the [source table](../docs/measurements.md) to `archives/`. Only the TE archive is needed for the bitstream. Run `python -B fpga/channels.py archives` to recompute all paths. On each path, fit kf and a√f + bf by least squares over 0.01–10 GHz, then score the next 1,000 points at 10.01–20 GHz. Median RMSE across 16 cable paths drops from 3.648319 to 0.355627 dB. Board RMSE drops from 2.438990 to 1.812844 dB but the maximum absolute residual increases from 3.419510 to 4.413578 dB. These are frequency holdouts within a channel. They do not measure errors on a new device or the BER of a physical receiver.

## 复现 / Reproduce

从仓库根目录执行，使用新的输出目录。Node.js 22 或 24、Python 3.11+、Icarus Verilog 12、Yosys 0.33、nextpnr-ice40 0.11.1 和 IceStorm。若未安装 yosys-config，可将 YOSYS_DATDIR 指向包含 ice40/cells_sim.v 的 Yosys 数据目录。本站记录使用 YoWASP nextpnr 和 icepack，在 route 后加 `--yowasp`。使用原生工具时省略此选项。

Run from the repository root with a new build directory. Set YOSYS_DATDIR to the Yosys data directory if yosys-config is unavailable. Omit `--yowasp` for native nextpnr and icepack.

~~~sh
python -B fpga/test_bench.py
python -B fpga/bench.py prepare out/ice archives
python -B fpga/bench.py rtl out/ice
python -B fpga/bench.py synth out/ice
python -B fpga/bench.py gates out/ice
python -B fpga/bench.py route out/ice --yowasp
~~~

软件预期值仅交给主机端核对。测试台从 TX 线上按位解码，比较首帧全部 1024 条记录，再检查下一帧的帧头。RTL 与综合后仿真均保留额外 8 字节帧头。位流在 `out/ice/design.bin`，布线报告在 `out/ice/route.json`。生成命令不会连接设备。

The testbench decodes TX at the centre of each bit and checks a full frame followed by the next header. The FPGA design never reads expected.bin. The build writes design.bin and route.json without accessing hardware.

## 后续实物核对 / Future bench check

实物验证需要确认板卡版本、电源和约束，按板卡官方流程载入位流，再从实际串口读回。安装 pyserial 后，使用 `python -B fpga/bench.py capture out/ice capture.bin --port PORT`，PORT 替换为实际端口。保留板卡版本、工具版本、位流摘要、原始文件和采集时间。捕获不会覆盖已有文件。已保存的单帧用 `python -B fpga/bench.py compare out/ice capture.bin` 复核。文件一致只证明内容相符，不能认证来源。

UART uses 1,000,000 baud, 8N1, header `LS19v001`, then 1024 big-endian records of 4 bytes each. Bytes travel least significant bit first. Capture synchronizes on a header and checks the next boundary, then saves just one frame. Preserve the raw bytes and acquisition metadata independently. A match cannot authenticate the source. No capture from a physical board is included.
