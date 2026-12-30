// Pair by sample identity, never by the order in the file picker. Retain
// ambiguous files individually so the operator can assign them by hand.
function pairRawFiles(files){
 const trim=s=>s.replace(/^[\s_.,、:;()[\]【】–—−-]+|[\s_.,、:;()[\]【】–—−-]+$/gu,'')
 const key=s=>trim(s).replace(/[\s_.,、:;()[\]【】–—−-]+/gu,' ').toLowerCase()
 const units='(?:hours?|hrs?|h|小[时時]|[时時])'
 const explicit=new RegExp('(?<![a-z0-9])(?:time|t|时间点|時間點)[_ :=-]*(00?|24)(?!\\d)(?:\\s*'+units+')?|(?<!\\d)(00?|24)\\s*'+units+'(?![a-z])','giu')
 const rows=Array.from(files,file=>({
  file,stem:file.name.normalize('NFKC').replace(/(?:\.ome)?\.(?:tiff?|czi)$/i,'').trim(),
  candidates:[],matches:new Set()
 }))
 const buckets=new Map()
 for(const row of rows){
  const {stem}=row
  const marked=[...stem.matchAll(explicit)]
  if(marked.length>1)continue
  // A bare 0 in a genotype or replicate name may not be the time.
  // Keep each possible position until we see the corresponding 24.
  const times=marked.length?marked:stem.matchAll(/(?<![a-z0-9])(0|24)(?![a-z0-9])/giu)
  for(const m of times){
   const left=trim(stem.slice(0,m.index)),right=trim(stem.slice(m.index+m[0].length))
   const identity=[left,right].filter(Boolean).join(' ')
   const side=(m[1]||m[2])==='24'?'late':'early'
   const c={row,name:identity||'样本',side}
   row.candidates.push(c)
   const ids=[JSON.stringify([key(left),key(right)])]
   // Only two explicitly timed files can pair across marker positions.
   if(marked.length)ids.push(JSON.stringify([key(identity)]))
   for(const id of ids){
    if(!buckets.has(id))buckets.set(id,{early:[],late:[]})
    buckets.get(id)[side].push(c)
   }
  }
 }
 for(const {early,late} of buckets.values()){
  if(!early.length||!late.length)continue
  // A duplicate on either side makes the entire proposed match ambiguous.
  const unique=early.length===1&&late.length===1
  for(const c of early)c.row.matches.add(unique?late[0]:null)
  for(const c of late)c.row.matches.add(unique?early[0]:null)
 }
 const result=[],used=new Set()
 for(const row of rows){
  if(used.has(row))continue
  const [other]=row.matches
  if(other&&row.matches.size===1&&other.row.matches.size===1){
   const [own]=other.row.matches
   const [early,late]=own.side==='early'?[own,other]:[other,own]
   result.push({name:early.name,early:early.row.file,late:late.row.file})
   used.add(early.row);used.add(late.row)
  }else{
   const c=row.candidates.length===1?row.candidates[0]:null
   result.push({name:c?.name||row.stem||'样本',early:null,late:null,[c?.side||'early']:row.file})
  }
 }
 return result
}
