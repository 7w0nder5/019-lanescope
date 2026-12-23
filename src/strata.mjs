// Each channel contributes the paired difference in errors over two payloads.
// Variance is estimated within strata before pooling equally weighted means.
export function poolContrast(strata,bitsPerChannel) {
  if (!Array.isArray(strata)||!strata.length||!Number.isSafeInteger(bitsPerChannel)||bitsPerChannel<1)
    throw RangeError('Stratum inputs')
  const n=strata[0].n
  let saved=0,added=0,better=0,worse=0,variance=0
  for(const row of strata) {
    if(!['n','sum','squares','saved','added','better','worse'].every(k=>Number.isSafeInteger(row[k]))||
       row.n!==n||n<2||row.sum!==row.added-row.saved||row.better+row.worse>n||
       row.better<0||row.worse<0||row.saved<row.better||row.added<row.worse||
       row.squares*n<row.sum**2) throw RangeError('Invalid paired stratum')
    variance+=(row.squares-row.sum**2/n)/(n*(n-1))
    saved+=row.saved
    added+=row.added
    better+=row.better
    worse+=row.worse
  }
  const channels=n*strata.length
  const delta=(added-saved)/(channels*bitsPerChannel)
  const se=Math.sqrt(variance)/(strata.length*bitsPerChannel)
  const margin=1.95996398454*se
  return {channels,saved,added,better,worse,ties:channels-better-worse,delta,se,lo:delta-margin,hi:delta+margin}
}

export function groupedContrast(study,options={}) {
  const {ctleBand=-1,adcBand=-1,rjBand=-1}=options
  const choices=[ctleBand,adcBand,rjBand]
  if(study.dfeVsLinear.length!==128||!choices.every(v=>[-1,0,1].includes(v)))
    throw RangeError('Contrast controls')
  const match=id=>choices.every((v,j)=>v===-1||v===((id>>(4+j))&1))
  const columns=Array.from({length:16},()=>[])
  const all=[]
  study.dfeVsLinear.forEach((row,i)=>{
    if (match(i)) {
      columns[i%16].push(row)
      all.push(row)
    }
  })
  const pool=rows=>poolContrast(rows,study.bitsPerReceiver/study.channels)
  return {total:pool(all),cells:columns.map(pool)}
}
