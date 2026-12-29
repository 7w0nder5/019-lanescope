// Stable URL fragments. Each page owns a distinct analysis, plot or measurement.
const entries=[
  ['eye','接收眼图','Receiver eye',-1,'扫描一个符号周期，比较采样端和均衡后的电平分布。','Scan one unit interval and compare the sampled and equalized levels.'],
  ['compare','接收机对比','Receivers',4,'所有接收机共用同一批采样，理想反馈单独列出。','All paths see identical samples. The oracle uses known prior symbols.'],
  ['phase','相位浴盆曲线','Bathtub',3,'冻结定时环和抽头，在每个采样偏移重新进行反馈判决。','Hold timing and taps fixed and rerun feedback at every sampling offset.'],
  ['contour','误码等高图','BER map',3,'每个相位重放一次，纵向门限扫描保留该相位的判决历史。','Replay each phase and freeze its decision history for the vertical scan.'],
  ['opening','三眼开度','Eye opening',0,'用相邻电平的 99% 和 1% 分位数计算开度，负值表示重叠。','Compare the 99th and 1st percentiles of adjacent levels. Negative gaps indicate overlap.'],
  ['mask','眼罩测试','Mask test',3,'调整菱形眼罩，统计落在禁区内的采样点。','Resize the diamond masks and count samples inside them.'],
  ['trace','符号追踪','Symbol trace',0,'逐拍查看发送、采样、均衡和最终判决，定位第一处错误。','Follow the transmitted, sampled, equalized and decided symbols through the first error.'],

  ['topology','物理截面','Channel layout',1,'按真实比例标出分段阻抗、封装电感和过孔电容。','Inspect section impedances, package inductance and via capacitance at their physical locations.'],
  ['response','散射参数','S-parameters',1,'比较插入、反射与群时延。导入实测网络后使用其原始频点。','Inspect transmission, reflection and group delay on the original frequency grid.'],
  ['smith','史密斯圆图','Smith chart',1,'在反射系数平面跟踪端口阻抗，检查互易性与无源性。','Follow input impedance on the reflection plane and check reciprocity and passivity.'],
  ['pulse','脉冲响应','Pulse response',0,'扣除传播时延，观察预游标与后游标怎样形成码间干扰。','Remove bulk delay and inspect precursor and postcursor interference.'],
  ['tdr','时域反射','TDR',1,'从 S11 变换到反射系数与表观阻抗。可切换频域窗。','Transform S11 into reflection and apparent impedance using a selectable window.'],
  ['locate','不连续点定位','Fault location',1,'用反射变化峰值估计距离，并与仿真几何位置对照。','Locate the largest reflection change and compare it with the board geometry.'],
  ['fixture','夹具去嵌','De-embedding',1,'级联两只已知夹具，去嵌并回代，估计重复测量不确定度。','Cascade known fixtures, de-embed, recascade and estimate repeatability.'],
  ['measured','实测通道库','Measured links',1,'查看公开背板与线缆测量的派生结果，或导入本地 S2P 和 S4P。','Inspect derived public measurements or import your own S2P or S4P file.'],
  ['coupling','相邻串扰','Crosstalk',2,'分解主通道与独立干扰源，调节耦合和相对时延。','Separate the victim and aggressor and vary coupling and relative delay.'],

  ['tx','发送预加重','TX equalization',0,'观察三抽头发送滤波器的电平与频率响应。','Inspect level transitions and frequency response of the three-tap transmitter.'],
  ['ctle','连续时间均衡','CTLE',3,'分开观察信道损耗、高频补偿和噪声提升。','Separate channel attenuation, high-frequency compensation and noise gain.'],
  ['noise','噪声预算','Noise budget',2,'在实际采样时刻分离线性失真、相邻干扰、热噪声和量化残差。','Separate distortion, interference, noise and quantization at the actual sample times.'],
  ['adc','量化与削顶','ADC',3,'比较浮点输入与逐级量化输出，区分满量程削顶和量化误差。','Compare input and reconstructed codes, distinguishing clipping from quantization.'],
  ['timing','时钟恢复','Clock recovery',3,'比较注入的时钟误差、环路校正和最终采样误差。','Trace injected timing error, loop correction and residual phase.'],
  ['loop','抖动传递','Jitter transfer',3,'用离散 PI 环的小信号模型比较跟踪与残余抖动。','Compare tracking and residual jitter in a linearized discrete PI loop.'],
  ['spectrum','抖动频谱','Jitter spectrum',2,'使用重叠 Hann 窗估计相位噪声功率谱，查找周期性杂散。','Locate periodic spurs using averaged overlapping Hann-window periodograms.'],
  ['scan','抖动容限','Jitter sweep',2,'保留物理波形和训练抽头，改变正弦抖动幅度与频率。','Keep the waveform and trained taps fixed and sweep sinusoidal jitter amplitude and frequency.'],

  ['taps','抽头系数','Equalizer taps',4,'前馈抽头作用于 ADC 样本，反馈抽头从输出中减去历史判决。','Feedforward taps weight ADC samples. Feedback taps subtract past decisions.'],
  ['convergence','训练收敛','Convergence',4,'观察训练期间的系数轨迹和更新前残差。','Track coefficient evolution and pre-update residuals during training.'],
  ['adaptation','算法对照','Adaptation',4,'在相同训练段上比较 QR、归一化 LMS 与递推最小二乘。','Compare QR, normalized LMS and recursive least squares on the same preamble.'],
  ['residual','残余码间干扰','Residual ISI',4,'估计判决误差与邻近发送符号的相关性。','Estimate how the equalization residual correlates with neighboring transmitted symbols.'],
  ['optimize','留出集调优','Tuning',4,'把训练段分为拟合与验证两部分，选择抽头结构后再评估载荷。','Select a tap layout on held-out training samples before scoring the payload.'],
  ['arithmetic','定点误差','Fixed point',3,'对同一组四前馈、二反馈抽头比较定点和浮点输出。','Compare fixed and floating arithmetic with four feedforward and two feedback taps.'],
  ['pipeline','流水线回放','RTL pipeline',3,'逐周期检查样本、乘加、判决与误码计数。','Step through the sample, multiply-accumulate, slicer and counters.'],

  ['sequence','序列检测','ML sequence',4,'把信道缩短到两个记忆符号，再比较最大似然路径和逐位判决。','Shorten the channel to two memory symbols and compare sequence and bit decisions.'],
  ['posteriors','后验概率','Posteriors',4,'用对数域前向与后向递推恢复四电平后验概率。','Recover four-level posterior probabilities by log-domain forward and backward recursions.'],
  ['calibration','软信息校准','LLR calibration',3,'分箱检验预测误差，并扫描对数似然比缩放对信息率的影响。','Check predicted error by bin and sweep log-likelihood scaling against information rate.'],
  ['confusion','判决混淆','Confusion matrix',4,'区分相邻与跨级判决错误，并比较两个 Gray 位。','Distinguish adjacent and multi-level errors and compare both Gray bits.'],
  ['bursts','突发传播','Burst errors',4,'标出实际反馈和正确历史反馈的误码位置，定位成串错误。','Locate runs of errors and compare actual feedback against correct prior symbols.'],
  ['coding','链路纠错','Coded link',5,'编码八个 RS 码字，经过模拟通道和接收机后逐字解码。','Encode eight RS words and decode them after full analog and receiver simulation.'],
  ['interleave','交织实验','Interleaving',5,'在相同串行位置注入连续错误，比较四档符号交织深度。','Inject the same wire burst at four symbol-interleaving depths.'],

  ['markov','反馈误差模型','Feedback model',5,'单后游标独立实验。对比已知历史与实际判决反馈的稳态误码。','Independent one-postcursor model. Compare known history with actual decisions in steady state.'],
  ['sensitivity','反馈失配','Tap mismatch',5,'保留前一拍发送与判决的 16 种组合，扫描抵消量。','Retain all 16 previous symbol pairs and sweep the cancellation coefficient.'],
  ['states','状态转移','Error states',5,'按判决与发送电平差合并状态，查看稳态占用和条件转移。','Group states by signed symbol error and inspect stationary occupancy and transitions.'],
  ['risk','块错误风险','Block risk',5,'固定边际误码率，比较相关误码与独立比特模型超出预算的概率。','Compare block-budget excess with independent bits at the same marginal error rate.'],
  ['rare','稀有突发估计','Rare bursts',5,'从首次错误的条件分布启动再生周期，估计长时间平均误码。','Launch renewal cycles from the conditional error distribution to estimate steady-state BER.'],
  ['importance','重要性抽样','Importance sampling',5,'移动高斯采样均值，再用似然权重还原原始尾概率。','Shift the Gaussian sampling mean and reweight each event to estimate the original tail.'],
  ['confidence','误码置信区间','BER uncertainty',0,'查看样本量限制、独立比特区间与按块重抽样的差异。','Inspect sample-size limits, independent-bit intervals and block resampling.'],

  ['field','实测回放','Measurement replay',-1,'复查 17 条公开实测通道的仿真载荷结果。','Inspect simulated payload results for 17 measured transmission paths.'],
  ['study','配对实验','Paired study',-1,'同一物理通道运行两个独立载荷，在通道层面比较接收机。','Compare receivers by channel, with two independent payloads per channel.'],
  ['transfer','跨帧校准','Scale transfer',-1,'第一帧选出的 LLR 倍率，换一帧后还能用吗？在 512 条留出通道上比较直接沿用和缩向 1 两种策略。','Can an LLR scale carry over to the next frame? Compare direct transfer and shrinkage toward unity on 512 held-out channels.'],
  ['contrast','反馈的代价','Feedback trade-off',-1,'切换速率、走线和接收条件，比较反馈均衡挽回的错误位与新增的错误位。','Compare bits saved and errors added by feedback across rates, lengths and receiver conditions.'],
  ['tie','等距路径','Tied paths',-1,'复查通道 50895 的两条同分路径。改变一个观测值，查看哪条路径的平方距离更小。','Compare two equal-cost paths on channel 50895. Perturb a single observation to break the tie.'],
  ['replay','逐条复算','Trial replay',-1,'输入通道编号重算两组载荷，选一组送回接收机对比和眼图。','Recompute both payloads for any channel ID and open one in the live receiver lab.'],
  ['endurance','连续主测','Endurance',-1,'检查分钟记录、分组统计与两次独立运行的数值残差。','Inspect minute records, parameter bins and numerical residuals from both runs.'],
  ['circuit','电路复核','Circuit reference',-1,'对照独立数值计算和 ngspice 分布参数电路。','Compare independent numerical and ngspice distributed circuit calculations.'],
  ['formal','硬件验证','RTL verification',-1,'查看逐周期比对、复位、反压、形式验证和综合记录。','Inspect cycle comparisons, resets, stalls, formal checks and synthesis.'],
  ['cosim','软硬件联调','Link to RTL',-1,'让合成通道与实测回放的 ADC 样本穿过同一个 RTL 核，逐符号核对定点计算。','Feed the same RTL core with simulated and measured-channel ADC streams and check every payload decision.'],
  ['precision','系数量程','Tap precision',-1,'固定系数总位宽，比较六种 RTL 小数位配置。先在半数通道上选型，再用另一半检验。','Keep tap width fixed. Select a fractional format on half the channels and check it on the other half.'],
  ['pairs','量程配对','Format pairs',-1,'从六种 RTL 格式中选两种。两者接收相同的帧，错误位差集中在哪一组？','Pick two RTL formats. Where do their error counts diverge on identical frames?'],
  ['audit','复现实验','Reproduction',-1,'检查独立求解器的观测范围、最大差异与复现入口。','Review the scope, maximum differences and reproduction commands of independent checks.']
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
