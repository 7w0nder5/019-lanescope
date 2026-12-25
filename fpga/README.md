# LaneScope · iCEBreaker v1.0e · PAM4 均衡器

**离线实现，未烧录、未上板。** [实现记录](implementation.json)包含输入文件摘要、串口帧与位流摘要。器件为 iCE40UP5K-SG48，时钟 12 MHz。按 [IceStorm 的参考约束](https://github.com/YosysHQ/icestorm/blob/main/examples/icebreaker/icebreaker.pcf)只接入 CLK 35 和 TX 9。板卡版本和接线必须先与实物核对。

从 IEEE 802.3 公开 TE 背板四端口测量生成模拟 ADC 样本。先输入 1,024 个训练符号，再发送前 1,024 个载荷符号的结果。每条 32 位，位 22 为饱和标记，位 21–20 为误码数，位 19–18 为 Gray 判决，位 17–0 为带符号 Q8 均衡值。

原并行结构的逻辑映射仅达到 7.51 MHz。试用 DSP 时出现额外的常量时钟域和 101.14 ns 跨域路径，因此未采用该结果。最终单时钟版本每个符号占 10 拍，复用乘法器完成四个前馈和两个反馈抽头。RTL 仿真对全部 2,048 个训练及载荷符号逐个核对原并行核。12 MHz 下运算阶段每秒处理 120 万个符号，串口分批读取另计。通道模型的 20 GBd 不代表板卡速率。

| 目标频率 | 布线后静态估计 | 逻辑单元 | 4 Kbit RAM | 串口记录 |
| --- | --- | --- | --- | --- |
| 12 MHz | 21.63 MHz | 1505 / 5280 | 17 / 30 | 1024 |

**Offline implementation. No physical board was programmed or measured.** Frequency is a static timing estimate for the selected part and seed. RTL and synthesized functional simulations do not include routed delays.

The TE backplane S4P supplies the channel response for a simulated ADC. After 1,024 training symbols the first 1,024 payload results are sent. Bit 22 flags saturation, bits 21–20 count errors, bits 19–18 hold Gray decisions and bits 17–0 hold the signed equalized value with eight fractional bits.

The original parallel logic missed timing at 7.51 MHz. A DSP mapping produced an additional clock domain and a 101.14 ns crossing. The final single-clock design shares one multiplier across four forward and two feedback taps. The testbench also checks the original parallel RTL on all 2,048 symbols. Ten clocks per symbol give 1.2 Msymbol/s during acquisition at 12 MHz, excluding serial drain. The 20 GBd channel rate belongs to the simulation.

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
