# 同样是 16 位，系数应该留几位小数？

[实验台](https://7w0nder5.github.io/019-lanescope/#precision) · [RTL](../rtl/lanescope_pam4_equalizer.sv) · [逐周期驱动](../validation/precision/driver.cpp) · [全量记录](../validation/precision/precision.csv.gz) · [统计汇总](../validation/precision/summary.json)

固定 4 抽头前馈、2 抽头反馈、16 位有符号系数、8 位样本小数和 18 位均衡输出。仅改变 `COEFF_FRAC`。设小数位数为 f，系数步长为 2⁻ᶠ，可用区间为 [−32768, 32767] × 2⁻ᶠ。步长变小与量程缩小同时发生。硬件设计的默认值为 14。

## 实验设计

使用[配对研究](validation.md)相同的 131,072 条模拟通道，每条两个独立激励。每帧 512 个训练符号，2,048 个载荷符号，结束时再空转一拍。每帧单独复位一拍。训练段和载荷段之间保留均衡器历史，错误率只统计载荷。按相同规则为每种格式限幅和舍入，比较 8、10、12、13、14、15 位小数。所有格式共享相同的未量化抽头。

- 选型集为编号 0–65535 的通道。按照总错误位数最小选型，若相同取小数位数较少者。编号 65536–131071 的通道仅作留出检验。每半包含全部 128 层，每层 512 条通道。这个拆分用于考察同分布下的外推，两次激励始终成对保留。
- 比较基准为默认的 14 位小数。每条通道先合并两个载荷，再求相对基准的 BER 差。各层独立计算样本方差，使用等权分层均值的正态近似区间。每个区间单独解释，其他位宽与全量表用于探索。
- 按固定规则插入连续及单拍的下游暂停，遇到反压时保持输入直至握手。复位后的空寄存器允许接收第一拍。每帧从 `frame % 113` 开始递增，在计数模 113 为 0、1、2 或模 37 为 9 时暂停。时钟周期包含复位、训练、载荷、反压与排空。
- Yosys 逐一展开原始 SystemVerilog 模块。默认设计直接生成，其余五个用 `chparam` 设置。CXXRTL 驱动显式稳定高低电平。每拍对照独立的有符号整数计算，检查输入握手、输出有效、均衡值、判决电平、格雷码、符号错与位错、限幅和三个累计计数器。输出失配立即停止。
- 独立链路使用 Python、SciPy、NumPy 和 C++ 从编号再生 ADC 与训练抽头。默认格式逐帧额外核对 JS 归档的错误位数和限幅系数个数。其他格式检查与各自数值参考的一致性。这里的硬件模型是周期仿真，工具耗时无法用于推断芯片时钟频率。

## 重建

完整实验需要 Python 3.11+、NumPy、SciPy、g++、Yosys 及与其版本配套的 CXXRTL 运行时头文件。先按[独立重建](validation.md)编译 `receiver.dll` 或 `receiver.so`。使用空的 `out/precision` 构建目录。给 `build.py` 的第一个位置参数是含 `cxxrtl/cxxrtl.h` 的目录。以下命令以已设置 `CXXRTL_RUNTIME` 的类 Unix 终端为例。Windows 改用本机目录和 `.dll`。YoWASP 可追加 `--yosys yowasp-yosys`。

```sh
python validation/precision/build.py "$CXXRTL_RUNTIME"
python validation/precision/run.py out/receiver.so out/rtl-smoke --frames 512 --workers 2
node validation/precision/audit.mjs --smoke
python validation/precision/run.py out/receiver.so out/rtl-all --workers 4
```

全量执行结束后，在单独的项目副本中用 `out/rtl-all` 的 `record.json` 和 `precision.csv.gz` 替换 `validation/precision` 中的对应文件，执行 `node validation/precision/audit.mjs --save`。直接运行 `node validation/precision/audit.mjs` 会读取归档，校验源文件、数据摘要、行序、暂停次数、取值范围、默认配置的逐帧一致性并重新计算所有分组统计。

数据表首列是 `frame = 2 × id + replica`，其次是暂停拍数。每种小数位数对应三列，分别是载荷错误位数、六个系数中超出量程的个数、载荷算术输出饱和的次数。三者必须区分。例如某帧有一个抽头超出量程，不代表该帧的输出触发过饱和。
