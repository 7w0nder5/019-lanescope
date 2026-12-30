// Stable URL fragments. Each page owns a distinct analysis, plot or measurement.
const entries=[
  ['eye','接收眼图','Receiver eye',-1,'三条接收路径用同一帧数据。先看 ADC 的错误位数，再看前馈均衡（FFE）和加入判决反馈（FFE + DFE）后分别错了几位。','Start with the ADC bit errors. Switch to FFE, then FFE + DFE to see how each stage changes the count on the same frame.'],
  ['compare','接收机对比','Receivers',4,'各路接收机处理同一组采样值。REF 用已知的前序符号做反馈，只作对照。','Every receiver gets the same samples. REF uses known past symbols for feedback and serves as a reference only.'],
  ['phase','相位浴盆曲线','Bathtub',3,'每换一个采样相位就重新做一次反馈判决，定时环和抽头保持不变。切到「电压」可单看门限的影响。','Each phase offset gets a fresh run of the feedback loop with timing and taps fixed. Switch to Voltage to isolate the slicer offset.'],
  ['contour','误码率分布图','BER map',3,'横向看采样偏移，纵向看门限偏移。每列重放一次，列内共用同一段反馈判决历史。','Each column replays the link at one sampling offset. Moving up or down changes the slicer threshold while keeping that column’s decisions fixed for feedback.'],
  ['opening','三眼开度','Eye opening',0,'用表中较高电平的 P01 减去较低电平的 P99。眼高小于零，说明相邻电平的分布已经重叠。','Subtract P99 of the lower level from P01 of the next level up. A negative eye height means the distributions overlap.'],
  ['mask','眼罩测试','Mask test',3,'在图下调整菱形眼罩的半宽和半高。表中分下眼、中眼、上眼列出落入禁区的采样点数。','Change the half width and half height below the plot. The table counts samples inside each of the three diamond masks.'],
  ['trace','逐符号判决','Symbol trace',0,'有 DFE 判错时，初始标线对准第一处。输入符号序号，可逐拍核对 TX、ADC、均衡输出和判决。','The marker starts at the first DFE error if there is one. Enter a symbol index to check TX, the ADC sample, the equalizer output and the decision.'],

  ['topology','物理截面','Channel layout',1,'沿横轴读出板上各段走线的阻抗。表里还列出了封装电感和过孔电容所在的位置。','Read the impedance of each trace section against distance along the board. The table locates the package inductance and via capacitance.'],
  ['response','散射参数','S-parameters',1,'S21 表示传输，S11 表示输入反射。切到「群时延」看不同频率的延迟。导入的网络沿用原始频点。','S21 shows transmission and S11 shows input reflection. Select Group delay for delay versus frequency. Imported data keep their original frequency points.'],
  ['smith','史密斯圆图','Smith chart',1,'沿 S11 轨迹读输入阻抗。图下的最大奇异值和最大互易误差分别用来检查无源性和互易性。','Follow S11 to read the input impedance. Check passivity with the largest singular value and reciprocity with the maximum reciprocity error.'],
  ['pulse','脉冲响应','Pulse response',0,'图中已扣除传播时延。看主峰前后各个符号时刻还剩多少幅度，这部分信号会叠到相邻符号上。','The plot removes bulk delay. Read the residual amplitude at symbol intervals on either side of the main peak to see how much spills into neighboring symbols.'],
  ['tdr','时域反射','TDR',1,'在图下切换频域窗，比较 S11 逆变换得到的累积反射和表观阻抗。先看「TDR 来源」确认使用的网络。','Check TDR source first. Switch the frequency window to see how it affects cumulative reflection and apparent impedance derived from S11.'],
  ['locate','不连续点定位','Fault location',1,'标线指向反射变化最大的位置。选用内建板时，可把估计距离和过孔的几何位置对照。','The marker locates the largest change in reflection. On the built-in board, compare that distance with the via position.'],
  ['fixture','夹具去嵌','De-embedding',1,'仿真中把左右夹具从测量结果里去掉，再接回去核对 S21。切到第二张图看重复测量的不确定度。','The simulation removes both known fixtures and reconnects them to check S21. The second plot shows uncertainty across repeated measurements.'],
  ['measured','实测通道库','Measured links',1,'这里保留的是公开背板和线缆测量结果。要用自己的数据跑仿真，点「导入」选择 S2P 或 S4P 文件。','These records come from published backplane and cable measurements. To simulate your own link, use Import and choose an S2P or S4P file.'],
  ['coupling','相邻串扰','Crosstalk',2,'改变「串扰耦合」看干扰脉冲的幅度，再调「干扰时延」看它相对主脉冲的位置。','Vary Crosstalk to change the aggressor pulse amplitude. Adjust Aggressor skew to shift the pulse relative to the victim.'],

  ['tx','发送预加重','TX equalization',0,'调整发送预游标或后游标，比较三抽头滤波器的奈奎斯特增益和预加重后的符号波形。','Change a TX precursor or postcursor and check the three-tap filter’s Nyquist gain alongside the pre-emphasized waveform.'],
  ['ctle','连续时间均衡','CTLE',3,'调高「连续时间均衡」，对照高频响应和噪声增益。图中只画模拟前端，信道损耗见「散射参数」。','Raise CTLE boost and check the high-frequency response and noise gain. This plot covers the front end only. See S-parameters for channel loss.'],
  ['noise','噪声预算','Noise budget',2,'表中把串扰、输入噪声和量化残差的 RMS 分别除以信号 RMS。切到「采样分量」看每个时刻的波形。','The table gives crosstalk, input noise and quantization residual as fractions of signal RMS. Select Sampled components to see how they vary over time.'],
  ['adc','量化与削顶','ADC',3,'固定 ADC 位宽，缩小满量程，检查削顶样本数。再固定量程、改变位宽，比较量化误差 RMS。','Reduce full scale at a fixed ADC width and check the clipped sample count. Then hold the range fixed and vary the bit width to compare RMS quantization error.'],
  ['timing','时钟恢复','Clock recovery',3,'把「定时恢复」从固定切到跟踪。对照注入误差和环路校正，读出校正后剩下的相位误差。','Switch Clock recovery from fixed to tracking. Compare the injected error with the loop correction and read the residual phase error.'],
  ['loop','抖动传递','Jitter transfer',3,'调整环路增益，看离散 PI 环小信号模型的跟踪拐点移到哪里，再读同一频率下的残余抖动。','Vary the loop gain in the linearized discrete PI model. Find the tracking corner and read the residual jitter response at that frequency.'],
  ['spectrum','抖动频谱','Jitter spectrum',2,'改变正弦频率，在注入和残余两条功率谱中找相应的峰。频谱用重叠 Hann 窗分段平均。','Change the sinusoidal jitter frequency and look for the peak in both the injected and residual spectra. Both use overlapping Hann windows.'],
  ['scan','抖动容限','Jitter sweep',2,'波形和训练好的抽头保持不变。扫描正弦抖动的频率和幅度，按图下的附加错误预算计算容限。','The sweep varies sinusoidal jitter frequency and amplitude with the waveform and trained taps fixed. Set the extra bit error budget below the plot to calculate tolerance.'],

  ['taps','抽头系数','Equalizer taps',4,'F 开头的抽头给 ADC 样本加权，D 开头的抽头给历史判决加权。两部分相减得到均衡输出。','F taps weight ADC samples. The equalizer subtracts the D taps’ weighted sum of past decisions from the F output.'],
  ['convergence','训练收敛','Convergence',4,'「学习曲线」记录每次更新前的误差。切到「主要抽头」，看误差降下来后哪些系数还在变。','Learning plots the error before each update. Switch to Main taps to see which weights keep changing after the error settles.'],
  ['adaptation','算法对照','Adaptation',4,'QR、归一化 LMS 和递推最小二乘用同一段数据训练。对照学习曲线和载荷误码，检查两者的排序是否一致。','QR, normalized LMS and recursive least squares train on the same data. Check whether the method with the lowest training error also makes the fewest payload errors.'],
  ['residual','残余码间干扰','Residual ISI',4,'横轴滞后 1 UI 对应一个符号。对照 ADC、FFE 和 DFE 三条曲线，找出哪些邻近发送符号仍与输出误差相关。','Each UI of lag represents one symbol. Compare ADC, FFE and DFE to see which neighboring symbols still correlate with the output error.'],
  ['optimize','留出集调优','Tuning',4,'用训练段的一部分拟合抽头，在留出的训练数据上按 EVM 选结构。再看载荷的错误位数有没有减少。','Fit the taps on part of the preamble. Pick the layout with the lowest EVM on the held-out portion, then check the payload error count.'],
  ['arithmetic','定点误差','Fixed point',3,'两路都用四个前馈抽头和两个反馈抽头。对照浮点与定点输出，区分数值差异和判决分歧。','Both paths use four feedforward and two feedback taps. Compare the fixed and floating outputs to see when a numerical difference changes a decision.'],
  ['pipeline','定点流水线回放','Fixed-point pipeline',3,'表中每行对应一个时钟周期。从 ADC 样本读到乘加结果（MAC），再核对 Gray 判决、发送值和这一拍的错误位数。','Read across a row from the ADC sample to the multiply-accumulate result (MAC). Check the Gray decision against TX and the error count for that cycle.'],

  ['sequence','序列检测','ML sequence',4,'把信道缩短到两符号记忆。表中对照 Viterbi 的最大似然路径（ML）和 BCJR 的逐位判决（MAP）。','The shortened channel has two symbols of memory. Compare the Viterbi sequence (ML) with the bitwise BCJR decisions (MAP) in the table.'],
  ['posteriors','后验概率','Posteriors',4,'选一个符号，读出四个电平各自的概率。BCJR 在对数域做前向和后向递推，再给出两个比特的 LLR。','Pick a symbol and read the probability of each of the four levels. BCJR uses forward and backward passes in the log domain to compute the two bit LLRs.'],
  ['calibration','软信息校准','LLR calibration',3,'按 LLR 大小分组，对照预测和观测的错误概率。「信息率」图给出 LLR 倍率改变时的 GMI。','Compare predicted and observed error rates in each LLR bin. The Information plot shows how GMI changes as you rescale the LLRs.'],
  ['confusion','判决混淆','Confusion matrix',4,'判错时，发送与接收电平相差一级算相邻错误，两级及以上算跨级错误。图下分别统计 Gray 码高位和低位的错误数。','A one-level jump is an adjacent error. Larger jumps count as multi-level errors. The readouts count errors in each Gray bit.'],
  ['bursts','突发传播','Burst errors',4,'DFE 用上一拍的判决作反馈，对照组用已知的发送值。对比累计错误曲线和连续错判的长度分布。','DFE feeds back its decisions. The reference uses the transmitted symbols. Compare their cumulative errors and the lengths of runs of wrong decisions.'],
  ['coding','链路纠错','Coded link',5,'八个 RS 码字经过模拟通道和接收机后逐字解码。对照表中的受损符号数和解码后残留的错误位数。','Eight RS codewords pass through the simulated channel and receiver. For each word, compare damaged symbols before decoding with bit errors left afterward.'],
  ['interleave','交织实验','Interleaving',5,'给定起始位和连续位数，四档交织深度在同一段串行数据上注错。看每个码字分到多少个受损符号。','Set the first bit and the burst length. Each of the four interleave depths sees the same burst. Check how many damaged symbols land in each codeword.'],

  ['markov','反馈误差模型','Feedback model',5,'这个独立模型只留一个后游标。两路分别用已知的发送值和接收机自己的判决做反馈，图下给出稳态 BER 的比值。','This separate model keeps one postcursor. Compare steady-state BER when feedback uses the transmitted symbols and when it uses receiver decisions.'],
  ['sensitivity','反馈失配','Tap mismatch',5,'横轴为反馈系数与后游标的比值，1 表示匹配。每个点都保留前一拍发送与判决的 16 种组合。','The horizontal axis gives the feedback coefficient divided by the postcursor. At 1 they match. Each point keeps all 16 previous transmit and decision pairs.'],
  ['states','状态转移','Error states',5,'按上一拍判决与发送电平的差值分组。稳态概率表示各组所占比例，转移概率描述下一拍落在哪一组。','Group symbols by the difference between the previous decision and transmitted level. Stationary probabilities give each group’s share. Transitions show where the next symbol goes.'],
  ['risk','块错误风险','Block risk',5,'两种模型的平均 BER 相同。改变块长或错误预算，看 DFE 相关误码与独立比特模型各有多大概率超限。','Both models have the same marginal BER. Change the block size or error budget to compare the chance of exceeding it with correlated DFE errors and independent bits.'],
  ['rare','稀有突发估计','Rare bursts',5,'每轮从首次判错的条件分布抽样，跟到下一次判对。曲线把累计估计的长期 BER 和解析值放在一起。','Start each cycle with a draw conditioned on the first error and follow it until the next correct decision. Compare the running long-term BER estimate with the exact value.'],
  ['importance','重要性抽样','Importance sampling',5,'提高门限，对照普通抽样和加权抽样。后者移动高斯分布的均值，再用似然比估计原分布的尾概率。','Raise the threshold and compare direct and weighted estimates. The weighted method shifts the Gaussian mean and uses likelihood ratios to recover the original tail probability.'],
  ['confidence','误码置信区间','BER uncertainty',0,'改动载荷长度，看零错上界怎样变化。表中把假设比特独立的 Wilson 区间与按块重抽样的区间并列。','Change the payload length to see how it affects the zero-error bound. Compare the Wilson interval for independent bits with the block bootstrap interval.'],

  ['field','实测回放','Measurement replay',-1,'17 条通道的 S 参数来自公开测量。图中各条路径的错误位数都来自仿真，用同样长的载荷统计。','The S-parameters come from public measurements of 17 paths. The error counts come from simulations with equal-length payloads.'],
  ['study','配对实验','Paired study',-1,'每条物理通道跑两帧独立载荷。先在通道内取平均，再看各接收机相对 DFE 的 BER 差值。','Each physical channel carries two independent payloads. Average the two results on each channel before comparing each receiver with DFE.'],
  ['transfer','跨帧校准','Scale transfer',-1,'在首帧拟合 LLR 倍率。用 512 条留出通道的次帧比较两种用法，一种直接沿用，一种先把倍率向 1 收缩。','Fit the LLR scale on frame 1. On frame 2 of each of 512 held-out channels, compare keeping that scale with moving it toward 1.'],
  ['contrast','反馈前后误码差','DFE vs FFE',-1,'按 CTLE、ADC 位宽或随机抖动筛选通道。按速率和走线长度读图，分开看反馈减少和新增的错误位。','Filter by CTLE, ADC width or random jitter. For each rate and trace length, check errors saved and errors added by feedback separately.'],
  ['tie','等距路径','Tied paths',-1,'通道 50895 的两条路径原本等距。选一个观测序号，微调电平，看累计平方距离差偏向哪一边。','Two paths tie on channel 50895. Select one observation and shift its level to see which path now has the smaller cumulative squared distance.'],
  ['replay','逐条复算','Trial replay',-1,'输入通道编号，重算两帧载荷。选一帧点「应用设置」打开接收机对比，再切到眼图检查同一帧。','Enter a channel ID to rerun both payloads. Pick one and use Apply settings to compare receivers, then open the eye for that frame.'],
  ['endurance','长时运行记录','Endurance',-1,'吞吐率图从各自的启动时间算起。对照两次独立运行的每分钟吞吐量、后游标分组统计和表里的数值残差。','Compare throughput by minute since each run started. The other plots group results by postcursor. The table lists numerical residuals for both independent runs.'],
  ['circuit','电路复核','Circuit reference',-1,'把独立数值计算与 ngspice 分段电路的结果对照。图下表格列出各条参考路径使用的工具和数值误差。','Compare independent calculations with an ngspice circuit that approximates a distributed line. The table lists each reference tool and its numerical error.'],
  ['formal','RTL 验证','RTL verification',-1,'逐周期仿真覆盖复位和反压。归档还包括形式证明与综合记录。尚未上板测试。','Cycle simulations cover resets and stalls. The archive also includes formal proofs and synthesis results. The design has yet to run on a board.'],
  ['cosim','链路与 RTL 联合仿真','Link to RTL',-1,'合成通道和实测网络都用仿真生成 ADC 样本。送进同一个 RTL 核后，逐符号核对 Q8 输出和 Gray 判决。','Both synthetic and measured channels supply simulated ADC samples to the same RTL core. Each Q8 output and Gray decision is checked symbol by symbol.'],
  ['precision','系数量程','Tap precision',-1,'系数总位宽不变，六种 RTL 格式只改小数位数。先用半数通道选格式，再用另一半检验误码和限幅。','Six RTL formats share one tap width but use different fractional bits. Choose a format on half the channels and check errors and clipping on the other half.'],
  ['pairs','量程配对','Format pairs',-1,'在图下给 A、B 选小数位数。两种格式处理同一帧，按哪一方出现系数限幅分组，逐组比较错误位数。','Choose the fractional bits for A and B. Both process the same frames. Compare error counts within groups defined by which format clipped a tap.'],
  ['audit','复现实验','Reproduction',-1,'表中列出独立求解器核对了哪些数据、差异有多大。逐条复算的唯一分歧可在「等距路径」里重放。','The table lists what the independent solvers checked and how far the results differed. Open Tied paths to replay the sole disagreement in the independent rerun.']
]
const chapters=[
  ['eye','眼图与判决','Eye & decisions','eye'],
  ['topology','物理通道','Channel','route'],
  ['tx','前端与时钟','Front end','clock'],
  ['taps','数字均衡','Equalization','taps'],
  ['sequence','检测与纠错','Detection & FEC','bits'],
  ['markov','统计模型','Statistics','stats'],
  ['field','验证记录','Validation','shield']
]

export const GROUPS=chapters.map(([id,zh,en,icon])=>({id,zh,en,icon,items:[]}))
let group=-1
export const VIEWS=entries.map(([id,zh,en,controls,helpZh,helpEn],index)=>{
  if (id===GROUPS[group+1]?.id) group++
  const item={id,zh,en,controls,helpZh,helpEn,group,index}
  GROUPS[group].items.push(item)
  return item
})
export function viewInfo(id) {
  const item=VIEWS.find(v=>v.id===id)
  if (!item) throw RangeError('Unknown instrument')
  return item
}
