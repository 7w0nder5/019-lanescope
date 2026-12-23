# 公开测量通道的复现

[实测回放](https://7w0nder5.github.io/019-lanescope/#field) · [混模核验](../validation/measurements/results.json) · [逐条记录](../validation/measurements/replays.json)

测量来自 IEEE 802.3 工作组的公开贡献材料。LaneScope 重新计算混模矩阵、传输损耗和模拟接收结果。仓库保留计算结果与来源摘要。原始 ZIP 和报告由贡献者所在站点提供。

## 数据来源

| 通道 | 原始文件与说明 | 本次使用 |
| --- | --- | --- |
| TE Connectivity，Megha Shanbhag，2011 年 5 月更新 | [27 英寸背板 ZIP](https://www.ieee802.org/3/100GCU/public/ChannelData/TEC_11_0512/shanbhag_01_0511.zip) · [报告](https://www.ieee802.org/3/100GCU/public/ChannelData/TEC_11_0512/shanbhag_02_0511.pdf) · [P802.3bj 目录](https://www.ieee802.org/3/100GCU/public/channel.html) | 11 个四端口网络，每个 2,001 个频点，0 至 20 GHz。其中 1 条直通路径进入接收机回放 |
| Amphenol ICC，Erdem Matoglu，2020 年 3 月 4 日 | [OSFP 2 m 25 AWG 线缆 ZIP](https://www.ieee802.org/3/ck/public/tools/cucable/matoglu_3ck_adhoc_01_030420_channels.zip) · [报告第 2 至 3 页](https://www.ieee802.org/3/ck/public/adhoc/mar04_20/matoglu_3ck_adhoc_01_030420.pdf) | 66 个四端口网络，每个 5,000 个频点，0.01 至 50 GHz。其中 16 条直通路径进入接收机回放 |

报告插损的独立读数比较使用 26.56 GHz 原始频点。16 条线缆直通路径和报告中包含 MCB 的两位小数插损最大相差 **0.00457 dB**。应用程序按实际符号率的二分之一计算奈奎斯特插损，在 53.125 GBd 下该频率为 26.5625 GHz。

## 从单端网络到差模传输

两份资料采用 `13|24` 配对。近端正负线为 1、3，远端为 2、4。其他文件需要根据端口表选择 `12|34`、`13|24` 或 `14|23`。每一对波变量取差与和，再各除以 √2。变换矩阵 M 按近端差模、远端差模、近端共模、远端共模排列。混模结果为 M S Mᵀ。对单端 50 Ω 参考，差模参考为 100 Ω，共模参考为 25 Ω。

[核验程序](../validation/measurements/verify.py) 用 scikit-rf 先重排端口，再调用 `se2gmm(p=2)`。总计 352,011 个频点，逐点比较全部 16 个复数元素，共 **5,632,176** 个复数。最大绝对差为 **4.01 × 10⁻¹⁶ 以下**。这项对照验证计算与端口变换的一致性。测量系统校准、端口物理接线与原始测量不确定度需按原报告核对。

## 在网页中重放

1. 下载所需 ZIP，在本机解压。先打开长背板默认实验，保持随机种子 19019 和 4,096 个载荷符号。
2. 按下表改动六个参数。其余值保持默认。点「导入」，选择 `1,3 | 2,4`，然后载入对应的四端口文件。
3. 在「接收机对比」中读取 ADC、FFE、DFE 和两种序列检测结果。使用页面「实测回放」对照归档中的同名记录。

| 设置 | 背板 | 线缆 |
| --- | --- | --- |
| 直通文件示例 | `TEC_Whisper27in_THRU_G14G15.s4p` | `P1TX1_P2RX1.s4p` |
| 符号率 | 20 GBd | 53.125 GBd |
| 上升时间 | 30 ps | 11 ps |
| 噪声 | 2 mV | 4 mV |
| CTLE | 9 dB | 9 dB |
| FFE / DFE | 11 / 6 | 11 / 6 |

例如背板路径在 10 GHz 的插损为 16.60845 dB。ADC 直接判决错 354 位，FFE 和 DFE 均观测到 0 个错误位。这个结果覆盖 8,192 个仿真位。短帧零错误不能证明目标误码率达标。

## 文件要求与数值边界

- 输入为 Touchstone 1.x 的 S 参数，支持 Hz、kHz、MHz、GHz 及 RI、MA、DB。参考阻抗为统一的正实数。双端口的文件顺序是 S11、S21、S12、S22，完整四端口按矩阵行读取。
- 文件至多 24 MiB，最多 65,536 个频点。接收机回放要求频率严格递增，至少 12 点，最高频率覆盖半符号率，最低频率不高于符号率的 3%。低频拟合区间至少 5 点，相邻展开相位差超过 0.99π 时拒绝回放。满足检查仍需确认不存在相位混叠。
- 先从低频段的相位斜率移除整体延迟，随后对复数残余做线性插值。缺失直流时保留最低点实部，将虚部线性延伸到零。最后一成频带使用余弦渐消，最高频率以外置零。对输入边沿施加 `0.5/fmax` 的上升时间下限。
- 接收机使用差模直通路径。串扰、时钟、端接假设、发送信号和前端噪声由仿真产生。回放的位错数不是线缆供应商的误码测试结果，不能用来声明符合以太网规范。

## 从 ZIP 复算

将两个原名 ZIP 放入 `out`，不必解压。脚本核对 SHA-256 后在内存中逐项读取。Python 环境需要 NumPy 和 scikit-rf，回放另需 Node.js。

```sh
python validation/measurements/verify.py out
python validation/measurements/replay.py out
```

`--save` 会更新对应的归档 JSON。若只想核验结果，省略它。外部测量输入不随离线包分发。
