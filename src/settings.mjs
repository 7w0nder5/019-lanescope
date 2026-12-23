// Human-scale controls. Convert to SI once in the physical model.
export const FORMAT = 'LaneScope/1'
const numeric=(initial,min,max,step,unit,zh,en,group)=>({initial,min,max,step,unit,zh,en,group})
const choice=(initial,choices,zh,en,group)=>({initial,choices,zh,en,group})

export const CONTROLS = Object.freeze({
  rate: numeric(26.5625,5,56,0.0001,'GBd','符号率','Symbol rate',0),
  seed: numeric(19019,1,4294967295,1,'','随机种子','Random seed',0),
  pattern: choice('PRBS15',['PRBS7','PRBS15','PRBS31','IID','PULSE','RUN16'],'发送序列','Pattern',0),
  count: choice(4096,[2048,4096,8192,16384],'载荷符号','Payload symbols',0),
  training: choice(1024,[256,512,1024,2048],'训练长度','Training symbols',0),
  height: numeric(800,200,1200,10,'mVpp','差分摆幅','Differential swing',0),
  rise: numeric(14,4,70,0.25,'ps','10–90% 上升时间','10–90% rise time',0),
  pre: numeric(0.04,-0.1,0.22,0.005,'','发送预游标','TX precursor',0),
  post: numeric(0.1,-0.1,0.32,0.005,'','发送后游标','TX postcursor',0),
  inner: numeric(1,0.6,1.4,0.005,'','内电平幅度','Inner level',0),
  length: numeric(370,20,620,1,'mm','走线长度','Trace length',1),
  impedance: numeric(50,35,70,0.5,'Ω','单端阻抗','Line impedance',1),
  velocity: numeric(165,130,210,1,'mm/ns','传播速度','Propagation speed',1),
  loss: numeric(13,0,30,0.1,'‰','介质损耗角正切','Loss tangent',1),
  skin: numeric(3.5,0,10,0.05,'mΩ/√Hz/m','集肤项系数','Skin term',1),
  via: numeric(0.24,0,1,0.01,'pF','过孔并联电容','Via shunt C',1),
  bond: numeric(0.28,0,1.4,0.01,'nH','封装串联电感','Package series L',1),
  fault: numeric(55,5,90,1,'%','过孔位置','Via position',1),
  stepZ: numeric(6,-20,20,0.5,'Ω','末段阻抗变化','Impedance step',1),
  noise: numeric(5,0,30,0.1,'mV','前端噪声 RMS','Input noise RMS',2),
  coupling: numeric(-29,-80,-6,0.5,'dB','串扰耦合','Crosstalk',2),
  skew: numeric(0.23,-2,2,0.01,'UI','干扰时延','Aggressor skew',2),
  jitter: numeric(0.014,0,0.12,0.001,'UI','随机抖动 RMS','RJ RMS',2),
  wander: numeric(0.044,0,0.35,0.001,'UI','正弦抖动峰值','SJ amplitude',2),
  jitterRate: numeric(4,0.1,80,0.1,'mUI⁻¹','正弦频率','SJ cycles / 1000 UI',2),
  ppm: numeric(0,-120,120,1,'ppm','时钟偏差','Clock offset',2),
  boost: numeric(6,0,16,0.25,'dB','连续时间均衡','CTLE boost',3),
  zero: numeric(0.18,0.04,0.6,0.005,'× Rs','零点频率','CTLE zero',3),
  bandwidth: numeric(0.82,0.4,1.7,0.01,'× Rs','前端低通极点','RX pole',3),
  bits: choice(7,[3,4,5,6,7,8,10,12],'ADC 位宽','ADC bits',3),
  fullScale: numeric(5.2,2,10,0.05,'','ADC 满量程 ±','ADC full scale ±',3),
  phase: numeric(0,-0.45,0.45,0.005,'UI','采样偏移','Sampling offset',3),
  clock: choice('fixed',['fixed','tracking'],'定时恢复','Clock recovery',3),
  loop: numeric(0.022,0.001,0.08,0.001,'','环路增益','Loop gain',3),
  ffe: choice(7,[3,4,5,7,9,11,15],'前馈抽头数','FFE taps',4),
  dfe: choice(3,[0,1,2,3,4,6,8],'反馈抽头数','DFE taps',4),
  algorithm: choice('QR',['QR','NLMS','RLS'],'自适应算法','Adaptation',4),
  ridge: numeric(0.004,0.0001,0.4,0.0001,'','正则化','Regularization',4),
  mu: numeric(0.21,0.01,1.2,0.01,'','NLMS 步长','NLMS step',4),
  forgetting: numeric(0.998,0.97,1,0.0001,'','RLS 遗忘因子','RLS forgetting',4),
  slicer: numeric(0,-0.5,0.5,0.005,'','判决门限偏置','Threshold offset',4),
  chainSeed: numeric(11949,0,1000000000000,1,'','反馈模型种子','Feedback case',5),
  sigmaScale: numeric(1,0.5,1.6,0.005,'×','模型噪声比例','Model noise scale',5),
  budget: numeric(5,0,24,1,'bit','块错误预算','Block error budget',5),
  block: choice(64,[16,32,64,128,256,512],'块符号数','Block symbols',5),
  depth: choice(4,[1,2,4,8],'交织深度','Interleave depth',5)
})

export const DEFAULTS=Object.freeze(Object.fromEntries(Object.entries(CONTROLS).map(([key,d])=>[key,d.initial])))

export function settings(changes={}) {
  if (!changes || typeof changes!=='object' || Array.isArray(changes)) throw TypeError('Settings object required')
  const result={...DEFAULTS}
  for (const [key,x] of Object.entries(changes)) {
    if (!Object.hasOwn(CONTROLS,key)) throw RangeError('Unknown setting '+key)
    const d=CONTROLS[key]
    const ok=d.choices ? d.choices.includes(x) :
      Number.isFinite(x) && x>=d.min && x<=d.max && (d.step!==1 || Number.isInteger(x))
    if (!ok) throw RangeError('Invalid '+key)
    result[key]=x
  }
  return result
}

export function projectJson(config) {
  return JSON.stringify({format:FORMAT,settings:settings(config)},null,2)+'\n'
}

export function readProject(text) {
  if (typeof text!=='string'||text.length>65536) throw RangeError('Project size')
  const p=JSON.parse(text)
  if (p?.format!==FORMAT || Object.keys(p).length!==2 || !Object.hasOwn(p,'settings') ||
      !p.settings || Object.keys(p.settings).length!==Object.keys(CONTROLS).length) throw RangeError('Project schema')
  return settings(p.settings)
}
