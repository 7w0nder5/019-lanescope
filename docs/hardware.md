# PAM4 定点均衡与 RTL

这一模块把四抽头前馈均衡、两抽头判决反馈、PAM4 判决、Gray 解码和误码计数放在同一个带反压的逐符号状态机中。JavaScript 位真模型与 SystemVerilog 使用相同的定点格式和状态更新顺序。它用于核对数字实现边界，不替代模拟前端、时钟恢复或工艺时序分析。

## 数值约定

| 量 | 格式 | 说明 |
| --- | --- | --- |
| 输入与判决电平 | 16 位有符号 Q8 | PAM4 标称电平为 −768、−256、256、768 |
| FFE/DFE 系数 | 16 位有符号 Q14 | 顺序均从当前或最近项开始 |
| 乘加 | 40 位有符号 | 四项 FFE 相加，再减去两项 DFE |
| 输出 | 18 位有符号 Q8 | 超界时饱和到 [−131072, 131071] |
| 计数器 | 32 位无符号 | accepted、symbol error、bit error 分别饱和 |

乘积累加完成后统一右移 14 位。舍入到最近整数，恰好半整数时远离零。Gray 映射按电平递增依次为 `00`、`01`、`11`、`10`。判决门限为 −512、0、512，恰好落在门限上的值归入较高电平。

对第 n 个已接收符号，运算为：

```text
y[n] = round((Σ f[k]·x[n-k] − Σ d[k]·decision[n-1-k]) / 2^14)
```

只有 `in_valid && in_ready` 才会推进输入历史、判决历史和计数器。等待中的输出遇到 `out_ready=0` 时，所有可观察输出及内部状态保持。复位在上升沿同步采样，`rst_n=0` 会清空历史、待输出和计数器。

## JavaScript API

`src/hardware.mjs` 不导入运行库，可由浏览器直接加载。公开接口如下。

- `HARDWARE_FORMAT` 给出 tap 数、位宽、小数位、流水延迟和 Gray 表。
- `grayToLevelQ8(gray)` 将两位 Gray 码转换为 Q8 电平。
- `slicePam4Q8(value)` 返回 `{levelQ8, gray}`。
- `createHardwareState()` 返回复位状态。
- `stepHardware(state, input)` 模拟一个上升沿，返回 `{state, ports}`。
- `runHardware(frames)` 从复位状态运行一组周期输入。

`stepHardware` 的输入字段固定为：

```js
{
  rstN,
  inValid,
  outReady,
  sampleQ8,
  referenceGray,
  ffeTapsQ14,
  dfeTapsQ14
}
```

返回的 `ports.inReady` 是上升沿前的组合握手值。`accepted` 与 `consumed` 描述该上升沿的两个握手。其余端口是上升沿后的寄存结果。输入对象、状态对象、tap 长度或数值范围不符合约定时抛出 `RangeError`。

## RTL 接口

`rtl/lanescope_pam4_equalizer.sv` 的顶层模块为 `lanescope_pam4_equalizer`。默认参数与 JavaScript 格式相同。`in_ffe_taps` 和 `in_dfe_taps` 中的 tap `i` 位于 `[i*COEFF_W +: COEFF_W]`。

一次输入在被接收后的下一周期出现在输出端。输出端没有空闲槽位且 `out_ready=0` 时，`in_ready=0`。输出消费与下一输入接收可以发生在同一个上升沿，因此无反压时每周期接收一个符号。

## 可重放验证

正式记录位于 `validation/hardware/summary.json`。本次运行使用 32,768 个时钟周期，包含三次同步复位、635 个有效输入反压周期、32,129 个已接收符号和 42 次真实算术饱和。Python 独立模型和 Icarus 输出均与 JavaScript 逐周期一致。

```powershell
node --test tests/hardware.test.mjs
$env:LANESCOPE_IVERILOG = '<iverilog executable>'
$env:LANESCOPE_VVP = '<vvp executable>'
$env:LANESCOPE_YOSYS = '<yowasp-yosys executable>'
python validation/hardware/verify.py
```

验证脚本只通过上述环境变量或 `PATH` 解析工具。输入向量、`.vvp`、YoWASP 缓存和原始工具输出都放在系统临时目录，运行结束后删除。正式记录只保存工具文件名、清理后的版本、源码摘要和聚合结果。

形式验证检查同步复位、valid/ready 转移、反压保持、bubble 清零及三个饱和计数器的更新规则。Icarus 与独立 Python 负责覆盖完整定点算术。Yosys 另对默认参数执行综合检查。

## 边界

- 该 RTL 不包含模拟 CTLE、ADC、定时恢复或自适应系数更新。
- 形式证明验证控制和计数不变量，算术等价性由有限但较大的逐周期对照覆盖。
- 综合通过只证明 RTL 可被当前 Yosys 流程接受，不等于目标 FPGA 或 ASIC 已完成时序收敛、资源映射、功耗分析或板级验证。
- 性能记录反映本机验证脚本及工具组合，不代表硬件符号率。
