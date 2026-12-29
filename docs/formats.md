# 命令行与数据格式

[实验手册](manual.md) · [测量文件](measurements.md) · [夹具去嵌](fixture.md) · [源代码](../tools/lab.mjs)

在源码或离线包的根目录使用 Node.js 22 及以上版本。不需要安装 npm 包。命令正常完成时在标准输出给出结果，输入无效时退出状态为 1。请为每次 `--out` 选择未占用的目录名，父目录需要已存在。

## 同一个实验的三种入口

```sh
node tools/lab.mjs list
node tools/lab.mjs run backplane --coded --tune --out first
node tools/lab.mjs run first/project.json
node tools/lab.mjs capture first/capture.lsc
node tools/lab.mjs run examples/jump.json --s2p first/sweep.s2p
node tools/lab.mjs model 11949
node tools/lab.mjs trial 27 0 --out channel-27
node tools/lab.mjs transfer
node tools/lab.mjs transfer 705
```

- `list` 按行输出 ID、中文名、英文名，字段用制表符分隔。[所有预设的核心读数](../examples/results.csv) 可直接导入表格。
- `run` 接受预设 ID 或项目 JSON。若当前目录存在与预设同名的文件，使用 `./backplane` 明确选择本地文件，或用 `examples/backplane.json` 选择内建预设。`--coded` 另跑八个 RS 码字。`--tune` 报告留出集上 30 组结构的评分和选择，原项目的抽头设置保持原值。
- `capture` 按 LSC1 文件中的量化范围重建样本，用零门限偏置做直接判决。原工程若设置了非零门限偏置，两条路径的错误计数可以不同。
- `model` 给出一阶反馈模型的参数、七状态稳态概率、转移矩阵、各状态的条件平均位错率及突发量。十进制种子须为非负安全整数。
- `trial` 调用[生成研究数据的同一个函数](../validation/paired/experiment.mjs)。第一个参数是 0 至 131071 的通道编号，第二个是 0 或 1。终端返回 `record` 和 `config`。`--out` 另存该配置的物理链路实验。
- `transfer` 汇总[跨帧校准记录](transfer.md)。指定 256 至 767 之间的留出通道编号后，程序重新生成两帧，返回 `report` 和 `replay`。网页「跨帧校准」导出的 JSON 在 `archive` 下保留这两个字段。`replay.trace.cumulative` 是每个符号结束时的累计 GMI 变化，以整帧符号数归一化。

### 网络输入

```sh
node tools/lab.mjs run backplane --s2p device.s2p --out measured
node tools/lab.mjs run backplane --s4p P1TX1_P2RX1.s4p --order "13|24"
node tools/lab.mjs deembed assembly.s2p left.s2p right.s2p dut
```

四端口输入必须明确指定 `--order`。双端口不接受该选项。`deembed` 的三个文件按总网络、左夹具、右夹具排列，要求频率网格与参考阻抗一致。结果写到 `device.s2p` 与 `diagnostics.json`。先检查奇异点、病态点和最坏条件数再使用。奇异点会被跳过，有效点不足两个会报错。

## 链路实验输出

| 文件 | 内容 |
| --- | --- |
| `project.json` | 链路和模型设置。导入的网络文件需另行保管 |
| `summary.json` | 通道、采样、判决、Viterbi、BCJR、定点参考及所选附加分析 |
| `wire.csv` | 每个载荷符号一行，第一行是列名 |
| `capture.lsc` | ADC 码与发送参考电平 |
| `sweep.s2p` | 当前双端口网络的 RI 表示。四端口输入会导出差模子矩阵 |
| `taps.json` | 当前浮点抽头和独立拟合的四前馈、两反馈硬件抽头 |

浏览器还支持当前图表 PNG、图表 CSV、测量明细 CSV、独立 HTML 报告。网页「链路指标」保存当前物理链路的基本读数，CLI 的 `summary.json` 包含额外的序列检测和硬件结果。专项仪器的重现应同时保存报告和项目。网页导出的文件名包含种子或视图 ID。

### 项目 JSON

[默认文件](../examples/backplane.json) 是完整示例。根对象只有 `format` 和 `settings` 两项，格式标识为 `LaneScope/1`。所有设置、类型、单位、可选值与边界统一定义在 [src/settings.mjs](../src/settings.mjs)。缺项、额外键、错误类型、非有限数值和不支持的版本会被拒绝。不要手工转换键名或单位。

### wire.csv

| 字段 | 含义 |
| --- | --- |
| `symbol` | 从零起算的载荷位置，不含训练段 |
| `tx`, `tx_gray`, `tx_ffe` | 原始电平、Gray 值和发送预加重输出 |
| `phase_error_ui`, `correction_ui` | 总采样相位误差与跟踪环控制量，单位 UI |
| `rx_before_adc`, `adc_code`, `adc_level` | 增益调整后的采样、无符号码和量化箱中心 |
| `ffe_level`, `dfe_level` | 独立训练的纯前馈输出与联合均衡输出 |
| `decision`, `gray` | 联合均衡器的离散电平、Gray 值 |
| `msb_error`, `lsb_error` | 两位的异或错误标记，逐行累加得到 DFE 错误位数 |
| `oracle` | 上一时刻读入正确符号时的离散判决 |

### LSC1 二进制布局

开头四个字节是 ASCII，其余多字节字段均为小端，无填充。文件长度必须等于 `32 + 3N`。ADC 位宽为 3 至 12，N 为 1 至 16384。零起算偏移如下。

| 偏移 | 类型 | 内容 |
| --- | --- | --- |
| 0 | char[4] | `LSC1` |
| 4 | uint32 | N |
| 8 | uint32 | ADC 位宽 b |
| 12 | uint32 | 随机种子 |
| 16 | float64 | 每秒符号数 |
| 24 | float64 | 满量程绝对值 A |
| 32 | uint16[N] | ADC 码 k，每码小于 2 的 b 次方 |
| 32 + 2N | int8[N] | 发送参考电平，取 −3、−1、1、3 |

读回量化箱中心的公式为 `(k + 0.5) × (2A / 2^b) − A`。记录只包含载荷。没有训练前缀、守卫符号和定时环历史，需要重新训练时请保存项目与原网络。

```python
import struct
from pathlib import Path

data = Path("first/capture.lsc").read_bytes()
magic, n, b, seed, rate, scale = struct.unpack_from("<4sIIIdd", data)
assert magic == b"LSC1" and 1 <= n <= 16384 and 3 <= b <= 12
assert len(data) == 32 + 3*n
codes = struct.unpack_from(f"<{n}H", data, 32)
tx = struct.unpack_from(f"<{n}b", data, 32+2*n)
assert max(codes) < 2**b and set(tx) <= {-3,-1,1,3}
levels = [(k + 0.5) * 2*scale / (2**b) - scale for k in codes]
print(n, seed, rate, levels[:4], tx[:4])
```

### 抽头符号约定

`forward[k]` 乘以 `x[n + delay − k]`。反馈抽头乘以已判的 `a[n − 1 − k]` 后相减。硬件系数以有符号整数存储，除以 16384 得到实数。`clipped` 记录超出系数量程的项数，`delay` 只描述算法对齐。握手和流水时序见[硬件说明](hardware.md)。
