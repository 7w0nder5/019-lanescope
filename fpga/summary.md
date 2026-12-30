# 把串口发送放进下一帧训练窗口

[逐码模式](board.sv) · [诊断模式](summary_board.sv) · [TX 测试台](summary_tb.sv) · [软件参考](summary.py) · [实现记录](summary.json)

采集 1,024 个训练符号和 1,024 个载荷符号，均衡器只需约 1 ms。若逐码回读，光串口就得再等 41.04 ms。对固定 ROM 反复做自检时，主机只要知道结果是否改变、错误有多少、第一次异常在哪里即可。诊断模式在此处节省时间。如果需要恢复每个符号的 Q8 值或错误位置，仍要使用逐码模式。逐码、原诊断和带序号的诊断顶层各自生成位流。

| TX 仿真，12 MHz、1 Mbaud、8N1 | 逐码 | 诊断 |
|---|---:|---:|
| 帧头 | LS19v001 | LS19s001 或 LS2! |
| 每帧字节 | 4,104 | 24 |
| 串口有效发送时间 | 41.040 ms | 0.240 ms |
| 相邻帧首个起始位的间隔 | 506,822 拍 | 12,293 拍 |
| 按时钟折算的帧间隔 | 42.2352 ms | 1.0244 ms |

三个顶层都用一个乘法器，启动间隔 6 拍。首个输入握手到最后一次提交间隔 2,047 × 6 + 9 拍。再用一个边沿复位，下一个边沿重新接收，合计 12,293 拍。逐码模式另需 4,104 × 120 拍传输、1,024 × 2 拍读同步 RAM 和 1 拍装帧头，合计 506,822 拍。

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

## LS2! 的序号、传输校验和重新同步

[在线注错](https://7w0nder5.github.io/019-lanescope/telemetry.html) · [离线页](../docs/telemetry.html) · [流式解析器](transport.py) · [注错脚本](faults.py) · [计数与反例](transport.json)

原诊断包只保存源数据的 CRC-32。主机有完整软件参考时可以逐字节发现一包内容不符，但相同的自检结果在每轮都一样。四个包中删掉一整包，剩余内容和合法的三包完全相同。原协议没有包序号，也无法只凭一个诊断包重新计算 4,096 字节载荷的 CRC-32。

新顶层 `tracked_board` 复用 `summary_board` 的计数器、首个异常和 UART。在每个字节起始位的 12 拍内，用前 8 拍依次处理一位校验，不增加串口字节或发送间隙。每次发送完最后一位后序号加一。

| 字节 | LS2! 字段 |
|---|---|
| 0–3 | 固定标识 `4c 53 32 21` |
| 4–5 | 16 位大端序号，从 0 开始，65,535 后回到 0 |
| 6–21 | LS19s001 原有的字节 8–23，包含全部计数、首个异常与原载荷 CRC-32 |
| 22–23 | 前 22 字节的 CRC-16/IBM-3740，大端，初值 0xffff，多项式 0x1021，不反射，最终异或值为 0 |

`Decoder.feed` 接受任意大小的字节块，保留最多 23 个未处理字节。包头后的校验或字段检查失败时只跳过一个字节，避免漏掉嵌在坏包里的新包头。首个异常的 Q8 按 18 位补码解读，Gray 判决按 −512、0、512 切分，饱和标志为真时必须落在数值端点。主机还检查首个异常之后是否有足够的符号容纳剩余错误。

只检查包头和 CRC-16 时，下面这个错包能通过校验。在 `P2TX2_P1RX2.s4p` 的迁移系数仿真中，向序号 1 的偏移 16 插入 `e5`。按原 24 字节取包，末尾读到的 `a7 de` 恰好等于前 22 字节的 CRC-16。首个异常发生在符号 41，Q8 整数由 −499 变为 −6658，判决却仍是 01。低于 −512 时应为 00。字段核对拒绝了这个包，并从序号 2 恢复。可以在交互页关掉判决检查重现误收。

每条路径与系数组合取固定的 16 字节诊断内容，软件生成序号 0、1、2、3 的包。只编辑序号 1。下表按实际接收的 24 字节是否与相应原包完全相同统计错收。测试针对已经解调出的字节，未模拟 UART 波形抖动、设备复位和多次同时损坏。

| 32 组仿真输入 | 试验数 | 仍收到原包 | 序号 1 缺失 | 错收改写包 | 恢复序号 2 |
|---|---:|---:|---:|---:|---:|
| 逐位翻转 | 6,144 | 0 | 6,144 | 0 | 6,144 |
| 逐字节删除 | 768 | 0 | 768 | 0 | 768 |
| 25 个位置各插入 0–255 | 204,800 | 16,448 | 188,352 | 0 | 204,800 |

插在包前或包后共 16,384 次，原包仍然存在。内部插入也有 64 次保留了完全相同的 24 字节。该统计只针对这 32 组数据和指定序号。CRC 和字段检查都无法保证发现所有损坏。若删除的最后一个字节恰好和下一包开头相同，接收端甚至能从下一包借到一字节，导致下一包失去标识。

在有序且发送器不重启的前提下，按 16 位序号正向差值推测缺包数。差值为 0 记作重复，差值为 1 包含正常回绕，2–32,767 记为缺口，更大的跳变记为不连续并重新建立起点。序号约每 67 秒回绕。文件首尾之外的缺包、整圈丢失、复位或乱序不能仅凭序号区分。无效尾部或重复包会使 `--strict` 返回非零状态。解码只检查格式与一致性，不会把结果与所用 ROM 的逐码软件参考自动比对。

## 复算与证据

仅需 Python 3.11+ 与 Icarus Verilog。合成输入会故意破坏训练段参考标签，检查统计量只覆盖载荷。六组输入覆盖无异常、最后一个 Q8 值变化但 Gray 判决不变、最后一个符号双位错、混合错、全帧双位错和交替正负饱和。第二组只有 CRC 改变。

~~~sh
python -B fpga/test_summary.py
python -B fpga/test_transport.py
python -B fpga/faults.py
python -B fpga/summary.py
~~~

完整重建另需 Node 22/24 和[两份原始 ZIP](../docs/measurements.md)。`--archives` 从 17 条公开实测 S 参数路径重建 17 组本地系数和 15 组迁移系数。每组固定种子 19019，取首 1,024 个载荷符号。逐位结果由软件生成，原诊断 RTL 连续重复两次，带序号版本连续重复四次，每次都从 TX 解码并比较。带序号版本的六组合成用例还核对 65534、65535、0、1 的回绕。这里的 32 组流与[四个种子、每帧 4,096 载荷符号的配对研究](transfer.json)口径不同。

~~~sh
python -B fpga/summary.py --archives archives
python -B fpga/summary.py --archives archives --build out/paired --yowasp
python -B fpga/summary.py --compare out/paired/expected.bin out/paired/summary.bin
python -B fpga/transport.py out/paired/tracked.bin --packets --strict
~~~

构建目录必须尚不存在。使用 YoWASP 时，把 `YOSYS_DATDIR` 设为含 `ice40/cells_sim.v` 的共享目录。去掉 `--yowasp` 则调用系统 Yosys、nextpnr-ice40 和 icepack。倒数第二条命令演示软件参考格式，可将第二个输入替换为保存的单帧文件。最后一条命令读取带序号顶层的网表仿真捕获，可将路径替换为离线保存的二进制文件。原逐码捕获命令只识别 LS19v001。所有上述复算均离线进行。

## 同一套工具重建三个顶层

Icarus 13.0、YoWASP Yosys 0.72 和 nextpnr-ice40 0.11.1，时钟约束 12 MHz，使用相同 TE 输入和引脚。三个顶层的 RTL 与映射后功能网表均通过连续帧逐字节对照，带序号版本每次检查四帧，其余各两帧。测试台逐位检查每个比特的 12 拍。32 组合成接收流里 31 组出现误码，覆盖非零计数和首错位置。这里的时钟上限来自布线估计，尚未上板。

| 顶层 / Top | LC | 4 Kbit RAM | 种子 1 / MHz | 种子 2 / MHz | 种子 3 / MHz |
|---|---:|---:|---:|---:|---:|
| board | 1,362 | 17 | 25.72 | 26.15 | 26.71 |
| summary_board | 1,552 | 9 | 23.25 | 24.17 | 24.17 |
| tracked_board | 1,627 | 9 | 23.08 | 25.01 | 24.49 |

相比逐码顶层，原诊断模式省下 8 个结果缓存块，多用 190 个逻辑单元。加入包序号与校验再增加 75 个逻辑单元，RAM 用量和帧间隔不变。此前的[19.98 MHz 记录](implementation.json)使用 Yosys 0.33，不能与上表混用。

## Reproducing the comparison

With the same Yosys 0.72 flow and three placement seeds, diagnostic mode saved eight RAM blocks and added 190 logic cells. The tracked version adds 75 more logic cells, keeping nine RAM blocks and the same 12,293-clock period. All nine routes met 12 MHz. Keep the earlier Yosys 0.33 clock estimate separate.

The full trace sends all 1,024 payload records after acquisition. In diagnostic mode each result feeds a byte-wide CRC for four clocks before the next retirement at six clocks. The 24-byte packet takes 2,880 clocks to transmit during the next 1,024 training symbols. At 12 MHz the frame period on simulated TX falls from 506,822 to 12,293 clocks. Equalizer throughput and the simulated channel rate stay unchanged.

After the eight ASCII bytes `LS19s001`, read four big-endian 16-bit fields for symbol errors, bit errors, saturations and the first payload index with an error or saturation. The last two 32-bit fields hold that raw record and the CRC-32/ISO-HDLC of the original 4,096 payload bytes. An empty fault list gives index 0xffff and record 0. CRC collisions are possible. Use the original top to inspect individual decisions.

The first command block above runs the archive checks, the mutation sweep and six synthetic cases. The optional ZIP inputs add 32 streams from 17 measured paths with simulated ADC values, using seed 19019 and the first 1,024 payload symbols per stream. The paired build uses a fresh directory and needs Icarus, Yosys, nextpnr-ice40 and icepack. With YoWASP set `YOSYS_DATDIR` to the shared directory containing `ice40/cells_sim.v`. The TX testbench checks all 12 samples of every bit in two consecutive frames. The tracked top sends four frames per check. Directed tests start at sequence 65,534 and cross zero. Only the TE replay was synthesized. No board, analog timing or physical link was tested.

### Detecting losses and byte slips

[Try the two checks](https://7w0nder5.github.io/019-lanescope/telemetry.html?lang=en). The tracked packet starts with ASCII `LS2!` and a big-endian 16-bit counter, followed by the 16 original summary bytes and a big-endian CRC-16/IBM-3740 over bytes 0–21. The original CRC-32 covers 4,096 payload bytes that are absent from the diagnostic packet. The extra transport check runs during the UART start bits.

In the transferred P2TX2_P1RX2.s4p simulation, inserting E5 at offset 16 of sequence 1 changes the first faulty Q8 code from −499 to −6658. The first 24 bytes still pass CRC-16. Gray 01 contradicts the new level below −512. The host discards this record and recovers sequence 2. The sweep covers 6,144 one-bit flips, 768 byte deletions and 204,800 byte insertions across 32 simulated streams. All trials recovered the next intact packet. No altered record passed the combined checks. In 16,448 insertion trials the original packet remained intact. These counts apply only to the tested bytes, positions and sequence numbers.

Run `python -B fpga/faults.py` to recompute the counts and `python -B fpga/transport.py out/paired/tracked.bin --packets --strict` to inspect a saved stream. After a rejected marker, the decoder resumes one byte later and retains at most 23 bytes between reads. It treats forward steps of 2 through 32,767 as gaps in an ordered, uninterrupted stream and rebases on larger jumps. A 16-bit sequence wraps roughly every 67 seconds. Restarts, full wraps of missing data and leading or trailing loss can be ambiguous. CRC collisions and undetectable edits remain possible. No board test was performed.
