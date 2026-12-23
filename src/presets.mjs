import { settings } from './settings.mjs'

// Each setup opens at the instrument that demonstrates the change.
const recipes=[
  ['backplane','长背板 · 默认','Long backplane','eye',{}],
  ['jump','短距跳线','Short jumper','compare',{length:65,loss:7,via:0.1,bond:0.13,stepZ:0,noise:2,boost:0,pre:0,post:0}],
  ['distance','传输极限','Reach limit','phase',{length:460,noise:4,loss:15,boost:9,ffe:11,dfe:4}],
  ['aperture','采样窗口偏移','Late sampler','contour',{phase:0.14,length:260,post:0.07,slicer:0.13}],
  ['linearity','内眼压缩','Compressed inner eye','opening',{inner:0.66,length:200,noise:4,rate:20}],
  ['mask','裕量压缩','Mask margin','mask',{length:245,noise:6,jitter:0.025,boost:5,wander:0.055}],
  ['runs','连续同码','Runs of sixteen','trace',{pattern:'RUN16',rate:16,length:340,loss:16,noise:2}],
  ['neck','低阻抗末段','Low-Z tail','topology',{impedance:54,stepZ:-19,fault:40,length:225,via:0.05,bond:0}],
  ['dielectric','介质主导损耗','Dielectric loss','response',{loss:24,skin:0.25,rate:20,length:240,stepZ:0,via:0,bond:0}],
  ['skin','集肤效应','Skin loss','response',{loss:1,skin:8.6,rate:20,length:240,stepZ:0,via:0,bond:0}],
  ['match','匹配走线','Matched line','smith',{length:120,impedance:50,stepZ:0,via:0,bond:0,loss:0,skin:0}],
  ['capacitive','容性过孔','Capacitive via','smith',{via:0.88,bond:0,stepZ:0,length:165,loss:5}],
  ['inductive','感性封装','Inductive launch','pulse',{bond:1.2,via:0.06,length:154,impedance:47,stepZ:7,loss:4}],
  ['reflect','近端反射','Near reflection','tdr',{fault:18,length:280,stepZ:18,loss:3,skin:0.4,via:0,bond:0}],
  ['discontinuity','定位阻抗突变','Locate a step','locate',{length:365,stepZ:-15,fault:67,loss:3,skin:0.4,via:0,bond:0}],
  ['launch','连接器去嵌','Fixture removal','fixture',{rate:20,length:148,via:0.47,bond:0.38,stepZ:-11,loss:12}],
  ['quiet','静默相邻通道','Quiet neighbor','coupling',{coupling:-80,noise:2,rate:20,length:260}],
  ['xtalk','强串扰耦合','Strong crosstalk','coupling',{coupling:-9,skew:0.48,noise:2,rate:20,length:260}],
  ['prbs7','短周期 PRBS7','Short PRBS7','tx',{pattern:'PRBS7',pre:0.095,post:0.23,rate:10.3125,length:110}],
  ['prbs31','长周期 PRBS31','Long PRBS31','tx',{pattern:'PRBS31',count:8192,pre:0,post:0,rate:25,length:290}],
  ['single','孤立脉冲','Isolated marks','trace',{pattern:'PULSE',rise:28,length:140,rate:12.5,noise:1}],
  ['peak','高频提升','High-frequency boost','ctle',{boost:14,zero:0.09,bandwidth:1.25,length:325}],
  ['quietRx','窄带前端','Narrow front end','noise',{bandwidth:0.4,noise:10,boost:4,rate:25,length:180}],
  ['clipping','ADC 削顶','ADC overload','adc',{bits:5,fullScale:2.45,noise:1,rate:20,length:145,boost:4}],
  ['coarse','三位量化','Three-bit ADC','adc',{bits:3,fullScale:4.3,noise:2,rate:20,length:200}],
  ['drift','自由时钟漂移','Free-running drift','timing',{clock:'fixed',ppm:95,count:8192,rate:20,length:155}],
  ['recovery','闭环跟踪','Tracking loop','timing',{clock:'tracking',ppm:95,count:8192,rate:20,length:155}],
  ['jtf','低频周期抖动','Low-frequency jitter','loop',{clock:'tracking',wander:0.18,jitterRate:0.7,length:140,rate:20,loop:0.033}],
  ['spectral','时钟杂散','Clock spur','spectrum',{jitterRate:31.25,wander:0.11,jitter:0.009,count:8192}],
  ['stress','随机抖动压力','RJ stress','scan',{length:245,jitter:0.063,wander:0.12,rate:25}],
  ['taps','长记忆均衡','Long equalizer','taps',{ffe:15,dfe:8,length:396,loss:15,boost:10,training:2048}],
  ['lms','归一化 LMS','Normalized LMS','convergence',{algorithm:'NLMS',mu:0.32,training:2048,rate:32,length:245}],
  ['rls','递推最小二乘','Recursive least squares','adaptation',{algorithm:'RLS',forgetting:0.985,training:512,rate:32,length:245}],
  ['linear','关断反馈','Feedforward only','residual',{dfe:0,ffe:5,post:0,length:350}],
  ['tune','留出训练调优','Held-out tuning','optimize',{ffe:3,dfe:0,phase:0.13,training:2048,rate:32,length:270}],
  ['fixed','硬件拓扑','Hardware topology','arithmetic',{ffe:4,dfe:2,length:250,rate:32,noise:5}],
  ['rail','系数量程','Coefficient limits','pipeline',{ffe:4,dfe:2,length:355,rate:32,noise:2,boost:3,post:0.08}],
  ['target','缩短通道记忆','Shortened channel','sequence',{rate:53.125,rise:8,length:178,boost:8,ffe:9,noise:4,stepZ:0}],
  ['soft','软信息','Soft decisions','posteriors',{length:370,rate:25,noise:8,post:0.04}],
  ['mismatch','模型失配','Mismatched likelihood','calibration',{bits:4,length:330,noise:5,inner:0.72}],
  ['threshold','判决偏置','Slicer bias','confusion',{slicer:-0.35,length:320,rate:25,noise:7}],
  ['burst','成串错误','Error propagation','bursts',{length:440,post:0,boost:4,noise:6,ffe:5,dfe:4}],
  ['coded','码字恢复','Coded frame','coding',{depth:4,length:370,count:8192}],
  ['interleave','交织边界','Interleave boundary','interleave',{depth:2,length:290,rate:28,noise:7}],
  ['optimism','理想反馈陷阱','Oracle optimism','markov',{chainSeed:11949,sigmaScale:1,block:128}],
  ['rare','稀有突发事件','Rare bursts','rare',{chainSeed:11949,sigmaScale:0.5}],
  ['fast','短距高速链路','High-speed short reach','confidence',{rate:53.125,rise:9,length:90,boost:6,noise:2,count:16384,bits:8}]
]

export const PRESETS=Object.freeze(recipes.map(([id,zh,en,view,changes])=>Object.freeze({
  id,zh,en,view,config:Object.freeze(settings(changes))
})))

export function preset(id) {
  const recipe=PRESETS.find(x=>x.id===id)
  if (!recipe) throw RangeError('Unknown experiment')
  return recipe
}
