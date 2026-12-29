# 把串口发送放进下一帧训练窗口

[逐码模式](board.sv) · [诊断模式](summary_board.sv) · [TX 测试台](summary_tb.sv) · [软件参考](summary.py) · [实现记录](summary.json)

采集 1,024 个训练符号和 1,024 个载荷符号，均衡器只需约 1 ms。若逐码回读，光串口就得再等 41.04 ms。对固定 ROM 反复做自检时，主机只要知道结果是否改变、错误有多少、第一次异常在哪里即可。诊断模式在此处节省时间。如果需要恢复每个符号的 Q8 值或错误位置，仍要使用逐码模式。两个顶层各自生成位流。

| TX 仿真，12 MHz、1 Mbaud、8N1 | 逐码 | 诊断 |
|---|---:|---:|
| 帧头 | LS19v001 | LS19s001 |
| 每帧字节 | 4,104 | 24 |
| 串口有效发送时间 | 41.040 ms | 0.240 ms |
| 相邻帧首个起始位的间隔 | 506,822 拍 | 12,293 拍 |
| 按时钟折算的帧间隔 | 42.2352 ms | 1.0244 ms |

两个顶层都用一个乘法器，启动间隔 6 拍。首个输入握手到最后一次提交间隔 2,047 × 6 + 9 拍。再用一个边沿复位，下一个边沿重新接收，合计 12,293 拍。逐码模式另需 4,104 × 120 拍传输、1,024 × 2 拍读同步 RAM 和 1 拍装帧头，合计 506,822 拍。

诊断模式在每次提交后的 4 拍更新 CRC，最后一个字处理完后发送。下一帧训练期间没有新的载荷结果，2,880 拍的发送能在超过 6,144 拍的空窗内完成。发送器直接读稳定的计数器。改变训练长度、波特率或启动间隔时，需重新检查这两个时间条件。RTL 回归会在新数据覆盖未处理字或发送中的计数器时失败。

## LS19s001 格式

字节内低位先发，多字节字段按大端排列。每帧只统计 1,024 个载荷符号。

| 字节 | 内容 |
|---|---|
| 0–7 | ASCII 帧头 LS19s001 |
| 8–9 | Gray 判决有误的符号数，最多 1,024 |
| 10–11 | 错误位数，最多 2,048 |
| 12–13 | 算术饱和的符号数，独立于误码数 |
| 14–15 | 首个误码或饱和的符号序号，从 0 起，无异常为 0xffff |
| 16–19 | 首个异常的原始 32 位记录，无异常为 0 |
| 20–23 | 逐码帧去掉帧头后的 4,096 字节的 CRC-32/ISO-HDLC |

校验值覆盖判决、Q8 输出、错误数和饱和标志。主机用完整软件参考生成预期的 24 字节并逐字节比对。CRC 存在碰撞，不提供身份认证，也无法凭它恢复整帧。默认 TE 背板回放的 2,048 个载荷位恰好没有误码，CRC 为 `d4f5e3d6`。这个短样本不能证明链路长期无误码。

## 复算与证据

仅需 Python 3.11+ 与 Icarus Verilog。合成输入会故意破坏训练段参考标签，检查统计量只覆盖载荷。六组输入覆盖无异常、最后一个 Q8 值变化但 Gray 判决不变、最后一个符号双位错、混合错、全帧双位错和交替正负饱和。第二组只有 CRC 改变。

~~~sh
python -B fpga/test_summary.py
python -B fpga/summary.py
~~~

完整重建另需 Node 22/24 和[两份原始 ZIP](../docs/measurements.md)。`--archives` 从 17 条公开实测 S 参数路径重建 17 组本地系数和 15 组迁移系数。每组固定种子 19019，取首 1,024 个载荷符号。逐位结果由软件生成，RTL 连续重复两次，每次都从 TX 解码并比较。这里的 32 组流与[四个种子、每帧 4,096 载荷符号的配对研究](transfer.json)口径不同。

~~~sh
python -B fpga/summary.py --archives archives
python -B fpga/summary.py --archives archives --build out/paired --yowasp
python -B fpga/summary.py --compare out/paired/expected.bin out/paired/summary.bin
~~~

构建目录必须尚不存在。使用 YoWASP 时，把 `YOSYS_DATDIR` 设为含 `ice40/cells_sim.v` 的共享目录。去掉 `--yowasp` 则调用系统 Yosys、nextpnr-ice40 和 icepack。最后一条命令只演示软件参考格式，可将第二个输入替换为保存的单帧文件。原逐码捕获命令只识别 LS19v001。所有上述复算均离线进行。

## 同一套工具重建两个顶层

Icarus 13.0、YoWASP Yosys 0.72 和 nextpnr-ice40 0.11.1，时钟约束 12 MHz，使用相同 TE 输入和引脚。两套顶层的 RTL 与综合后功能网表均通过连续两帧逐字节对照。测试台逐位检查每个比特的 12 拍。32 组合成接收流里 31 组出现误码，覆盖非零计数和首错位置。这里的时钟上限来自布线估计，尚未上板。

| 顶层 / Top | LC | 4 Kbit RAM | 种子 1 / MHz | 种子 2 / MHz | 种子 3 / MHz |
|---|---:|---:|---:|---:|---:|
| board | 1,362 | 17 | 25.72 | 26.15 | 26.71 |
| summary_board | 1,552 | 9 | 25.22 | 25.01 | 25.01 |

诊断模式省下 8 个结果缓存块，多用 190 个逻辑单元。此前的[19.98 MHz 记录](implementation.json)使用 Yosys 0.33，不能与上表混用。

## Reproducing the comparison

With the same Yosys 0.72 flow and three placement seeds, diagnostic mode saved eight RAM blocks and added 190 logic cells. All six routes met 12 MHz. Keep the earlier Yosys 0.33 clock estimate separate.

The full trace sends all 1,024 payload records after acquisition. In diagnostic mode each result feeds a byte-wide CRC for four clocks before the next retirement at six clocks. The 24-byte packet takes 2,880 clocks to transmit during the next 1,024 training symbols. At 12 MHz the frame period on simulated TX falls from 506,822 to 12,293 clocks. Equalizer throughput and the simulated channel rate stay unchanged.

After the eight ASCII bytes `LS19s001`, read four big-endian 16-bit fields for symbol errors, bit errors, saturations and the first payload index with an error or saturation. The last two 32-bit fields hold that raw record and the CRC-32/ISO-HDLC of the original 4,096 payload bytes. An empty fault list gives index 0xffff and record 0. CRC collisions are possible. Use the original top to inspect individual decisions.

The first command pair above runs the archive checks and six independent synthetic cases. The optional ZIP inputs add 32 streams from 17 measured paths with simulated ADC values, using seed 19019 and the first 1,024 payload symbols per stream. The paired build uses a fresh directory and needs Icarus, Yosys, nextpnr-ice40 and icepack. With YoWASP set `YOSYS_DATDIR` to the shared directory containing `ice40/cells_sim.v`. The TX testbench checks all 12 samples of every bit in two consecutive frames. Only the TE replay was synthesized. No board, analog timing or physical link was tested.
