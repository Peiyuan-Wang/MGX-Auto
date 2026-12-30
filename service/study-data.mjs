// Shared by the standalone editor and the loopback service. Values are the
// unrounded detail rows of the final single-sample workbook.
export const STUDY_BOOK_LIMIT=256*1024*1024

// Old snapshots have no layer marker. Keep their result schema unchanged.
// Reversing the two file slots never creates a second record of the same layer.
export function studyLayer(result){
  return result?.layer==='L2'?'L2':'L1'
}
export function studyIdentity(result){
  return studyLayer(result)+':'+result.key.split(':').sort().join(':')
}

function studyProject(name,nextId){
  return {id:nextId(),name,groups:[1,2].map(i=>({id:nextId(),name:'实验组 '+i,capacity:12})),samples:[]}
}

export function newStudyProject(name){
  return studyProject(name,()=>crypto.randomUUID())
}

export function emptyStudy(){
  // Reading an unwritten study must be idempotent. This also keeps the
  // migrated project stable across refreshes and undo before its first save.
  let n=0
  return {version:2,projects:[studyProject('项目 1',()=> '00000000-0000-4000-8000-00000000000'+(++n))]}
}

// In both modes use the complete retained family. A recorded parent ID is
// the final assignment. Status describes its origin and is never rewritten.
function growthFamily(mother,children,hours,mode){
  if(!children.length)return null
  if(mode==='manual'&&!children.every(row=>row[7]==='人工确认'||row[7]==='人工指定'))return null
  const sum=children.reduce((total,row)=>total+row[3],0)
  const ratio=sum/mother[1],rgr=(ratio-1)/hours
  return [mother[0],mother[1],children.map(row=>row[0]).join(', '),children.length,sum,ratio,hours,rgr,100*rgr]
}

export function recalculateGrowth(result,mode='all'){
  if(result?.files?.length===1)throw Error('单个样本没有跨期关联，无法计算生长速率。')
  // Pre-0.12 records lack the edge exclusions needed for recalculation.
  if(!Array.isArray(result?.growth))throw Error('此记录缺少生长速率与边缘核查数据，请使用原图重新分析。')
  if(mode!=='all'&&mode!=='manual')throw Error('生长速率纳入方式无效。')
  const {size,parents,hours}=result
  if(!Array.isArray(size)||!Array.isArray(parents)||!Number.isFinite(hours)||hours<=0)
    throw Error('缺少有效的细胞明细或生长时间间隔。')
  const children=size.map(()=>[])
  for(const row of parents)if(row[1]!==null)children[row[1]-1].push(row)
  const growth=[]
  let total=0
  for(const [i,mother] of size.entries()){
    const row=growthFamily(mother,children[i],hours,mode)
    if(row){growth.push(row);total+=row[7]}
  }
  return {...result,growthMode:mode,growth,meanRgr:growth.length?total/growth.length:null}
}

export function validateStudy(book){
  function check(ok,message){if(!ok)throw Error(message)}
  function fields(obj,keys){
    check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),
          '实验数据字段不完整或格式不兼容，请检查备份文件。')
  }
  function id(value,ids){
    check(typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)&&!ids.has(value),'项目、实验组或样本编号错误或重复。')
    ids.add(value)
    return value
  }
  function name(value,set,kind,scope=''){
    const v=typeof value==='string'?value.trim():''
    check(v&&v.length<=60&&!/[\u0000-\u001f\u007f-\u009f\p{Cs}]/u.test(v),kind+'需填写 1 至 60 个有效字符。')
    const key=scope+v.normalize('NFC')
    check(!set.has(key),kind+'重复，请使用其他名称。')
    set.add(key)
    return v
  }
  const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
  const count=a=>Array.isArray(a)&&a.length>0&&a.length<=4000
  const finite=Number.isFinite
  const positive=v=>finite(v)&&v>0
  const close=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<=1e-12*Math.max(1,Math.abs(b))
  const text=(v,n=32767)=>typeof v==='string'&&v.length<=n&&!/[\u0000-\u0008\u000b-\u001f\u007f\p{Cs}]/u.test(v)
  function geometry(row,expected){
    fields(row,['count','area','projectedArea','radius','arc','curvature','profiles'])
    const {count,area,projectedArea,radius,arc,curvature,profiles}=row
    check(count===expected,'SAM 细胞数量与纳入的细胞明细不一致。')
    check((area===null||positive(area)&&projectedArea!==null&&area>=projectedArea)&&
          (projectedArea===null?radius===null:positive(projectedArea)&&positive(radius)&&close(radius,Math.sqrt(projectedArea/Math.PI))),
          'SAM 面积或等面积圆半径无效。')
    // Averaging several semicircles can put the unrounded value a few
    // floating-point steps above pi.
    check(Number.isSafeInteger(profiles)&&profiles>=0&&profiles<=18&&
          (arc===null||finite(arc)&&arc>=0&&(arc<=Math.PI||close(arc,Math.PI)))&&
          (curvature===null||finite(curvature)&&curvature>=0),'SAM 穹顶弧度、曲率或有效剖面数无效。')
    return {count,area,projectedArea,radius,arc,curvature,profiles}
  }
  function layerInfo(row){
    const withMedian=row!=null&&Object.hasOwn(row,'medianDepth')
    fields(row,['depth','thickness','coverage','lowConfidence','corrections',...(withMedian?['medianDepth']:[])])
    const {depth,thickness,coverage,lowConfidence,corrections}=row
    check(positive(depth)&&positive(thickness)&&[coverage,lowConfidence].every(v=>finite(v)&&v>=0&&v<=1)&&
          (lowConfidence<=coverage||close(lowConfidence,coverage))&&
          (!withMedian||row.medianDepth===null||finite(row.medianDepth)&&row.medianDepth>=0)&&
          Number.isSafeInteger(corrections)&&corrections>=0,'L2 层的投影参数、覆盖率、低置信比例或修正次数无效。')
    return {depth,thickness,coverage,lowConfidence,corrections,...(withMedian?{medianDepth:row.medianDepth}:{})}
  }
  function result(r,keys){
    const withGrowth=r!=null&&Object.hasOwn(r,'growth')
    const withMode=withGrowth&&Object.hasOwn(r,'growthMode')
    const withSAM=r!=null&&Object.hasOwn(r,'sam')
    // Missing mode identifies the original 0.12 manual-only calculation.
    const mode=withMode?r.growthMode:'manual'
    check(mode==='all'||mode==='manual','生长速率纳入方式无效。')
    const schema=['key','files','size','parents','asy','meanSize','rate','meanAsy','poor']
    const l2=studyLayer(r)==='L2'
    if(l2)schema.push('layer','layerInfo')
    if(withSAM)schema.push('sam')
    if(withGrowth)schema.push('growth','meanRgr','hours','edges')
    if(withMode)schema.push('growthMode')
    if(withGrowth&&r.provisional===true)schema.push('provisional')
    fields(r,schema)
    const {key,files,size,parents,asy,meanSize,rate,meanAsy,poor,growth,meanRgr,hours}=r
    const edges=withGrowth?r.edges:[]
    check(Array.isArray(files)&&(files.length===1||files.length===2)&&
          Array.from(files).every(f=>text(f,1024)&&f.trim())&&typeof poor==='boolean','缺少原图名称或配准状态。')
    const single=files.length===1
    check(typeof key==='string'&&key.length===(single?64:129),'原图标识长度不正确。')
    const hashes=key.split(':')
    check(hashes.length===files.length&&hashes.every(h=>/^[0-9a-f]{64}$/.test(h))&&
          hashes[0]!==hashes[1],'原图标识与文件数量不符或重复。')
    const sampleKey=studyIdentity(r)
    check(!keys.has(sampleKey),'本项目已保存这份原图的 '+studyLayer(r)+' 层。请编辑已有样本或更新它的分析结果。')
    keys.add(sampleKey)
    check(count(size)&&Array.isArray(parents)&&Array.isArray(edges)&&
          (single?parents.length===0:parents.length+edges.length>0)&&parents.length+edges.length<=4000&&
          Array.isArray(asy)&&asy.length<=size.length,'样本须包含对应时点的完整细胞明细。')
    if(single)check(withSAM&&!withGrowth&&!poor&&asy.length===0,'单期样本须有 SAM 数据，且不能包含跨期分析。')
    if(withGrowth)check(hours===24&&Array.isArray(growth)&&growth.length<=size.length,
                        '生长速率明细或时间间隔错误。')
    const kids=Array.from({length:size.length},()=>[])
    const parent=v=>v===null||Number.isInteger(v)&&v>=1&&v<=size.length
    // Original 24 h labels stay stable after removing some edge cells.
    // The disjoint union of the retained and excluded rows covers every ID.
    const late=Array(parents.length+edges.length+1),edgeMothers=new Set()
    for(const rows of [parents,edges])for(const [i,row] of rows.entries()){
      const edge=rows===edges
      check(Array.isArray(row)&&row.length===(edge?13:10)&&Number.isInteger(row[0])&&row[0]>0&&
            row[0]<late.length&&!late[row[0]]&&(!i||rows[i-1][0]<row[0])&&parent(row[1])&&
            (row[2]===null||finite(row[2])&&row[2]>=0&&row[2]<=1)&&positive(row[3])&&
            finite(row[4])&&finite(row[5])&&finite(row[6])&&text(row[7],100)&&text(row[8])&&parent(row[9]),
            'parents 表的编号、面积或关联数据错误。')
      late[row[0]]=row
      if(edge){
        const mother=row[1],area=size[mother-1]?.[1]
        check(mother!==null&&!edgeMothers.has(mother)&&!kids[mother-1].length&&positive(area)&&
              close(row[10],area)&&close(row[11],row[3]/area)&&row[11]>=.4&&row[11]<=.6&&
              text(row[12])&&row[12].trim(),'边缘排除记录与单后代关系、母格面积或面积比不一致。')
        edgeMothers.add(mother)
      }else if(row[1]!==null)kids[row[1]-1].push(row[0])
    }
    let cells=0,divisions=0,totalAsy=0,families=0,totalRgr=0
    for(const [i,row] of size.entries()){
      const children=kids[i]
      check(Array.isArray(row)&&row.length===(single?5:8)&&row[0]===i+1&&positive(row[1])&&
            finite(row[2])&&finite(row[3])&&finite(row[4])&&
            (single||row[5]===children.length&&row[6]===children.join(', ')&&text(row[7])),
            'size 表的编号、面积、坐标或后代清单不正确。')
      cells+=row[1]
      const expected=withGrowth&&growthFamily(row,children.map(id=>late[id]),hours,mode)
      if(expected){
        const g=growth[families++]
        check(Array.isArray(g)&&g.length===9&&g[0]===expected[0]&&g[2]===expected[2]&&
              g[3]===expected[3]&&g[6]===hours&&[1,4,5,7,8].every(k=>close(g[k],expected[k])),
              '生长速率与纳入的母格、全部后代面积或时间间隔不一致。')
        totalRgr+=expected[7]
      }
      if(children.length!==2)continue
      const [a,b]=children,A=late[a][3],B=late[b][3],pair=asy[divisions++]
      check(Array.isArray(pair)&&pair.length===7&&pair[0]===i+1&&pair[1]===a&&pair[2]===b&&
            pair[3]===A&&pair[4]===B&&close(pair[5],Math.abs(A-B)/(A+B))&&text(pair[6]),
            'asy 表与双后代编号、面积或不对称性计算结果不一致。')
      totalAsy+=pair[5]
    }
    check(asy.length===divisions&&close(meanSize,cells/size.length)&&
          (parents.length?close(rate,divisions/parents.length):rate===null)&&
          (divisions?close(meanAsy,totalAsy/divisions):meanAsy===null),'样本统计与原始明细不一致，请重新导出样本。')
    const clean={key,files:files.slice(),size:size.map(v=>v.slice()),parents:parents.map(v=>v.slice()),asy:asy.map(v=>v.slice()),meanSize,rate,meanAsy,poor}
    if(l2){
      check(withSAM&&Array.isArray(r.layerInfo)&&r.layerInfo.length===files.length,'L2 曲面测量和投影信息须与各时点一一对应。')
      clean.layer='L2'
      clean.layerInfo=files.map((_,i)=>layerInfo(r.layerInfo[i]))
    }
    if(withSAM){
      check(Array.isArray(r.sam)&&r.sam.length===files.length,'SAM 数据时点数与原图数量不一致。')
      clean.sam=files.map((_,i)=>geometry(r.sam[i],i?parents.length:size.length))
    }
    if(withGrowth){
      check(growth.length===families&&(families?close(meanRgr,totalRgr/families):meanRgr===null),
            '生长速率明细数量或样本均值与纳入的母格不一致。')
      Object.assign(clean,{growth:growth.map(v=>v.slice()),meanRgr,hours,edges:edges.map(v=>v.slice())})
      if(withMode)clean.growthMode=mode
    }
    if(r.provisional){
      check([...parents,...edges].every(row=>['候选','待核查','未关联'].includes(row[7])),
            '批量自动候选不可包含人工复核或 Agent 修改。')
      clean.provisional=true
    }
    return clean
  }
  const projectIds=new Set(),projectNames=new Set()
  function project(p,legacy=false){
    fields(p,legacy?['version','groups','samples']:['id','name','groups','samples'])
    check(Array.isArray(p.groups)&&Array.isArray(p.samples),'实验组或样本列表格式错误。')
    check(p.groups.length<=(legacy?3:10),legacy?'旧版实验库最多可有 3 个实验组。':'每个项目最多可创建 10 个实验组。')
    check(p.samples.length<=(legacy?90:500),'项目样本总数超出容量。')
    const ids=new Set(),groupNames=new Set(),members=new Map(),keys=new Set()
    const clean=legacy?emptyStudy().projects[0]:
      {id:id(p.id,projectIds),name:name(p.name,projectNames,'项目名'),groups:[],samples:[]}
    if(legacy&&p.groups.length)clean.groups=[]
    for(const g of p.groups){
      fields(g,legacy?['id','name']:['id','name','capacity'])
      const capacity=legacy?30:g.capacity
      check(Number.isInteger(capacity)&&capacity>=1&&capacity<=50,'实验组容量须为 1 至 50 的整数。')
      clean.groups.push({id:id(g.id,ids),name:name(g.name,groupNames,'组名'),capacity})
      members.set(g.id,{capacity,names:new Set()})
    }
    for(const s of p.samples){
      fields(s,['id','groupId','name','createdAt','updatedAt','result'])
      const {groupId,createdAt,updatedAt}=s,group=members.get(groupId)
      check(group,'请选择本项目中已创建的实验组。')
      check(group.names.size<group.capacity,'实验组容量为 '+group.capacity+' 个样本，L1 和 L2 各占一个名额，请先扩容或选择其他组。')
      check(iso(createdAt)&&iso(updatedAt),'样本保存时间无效。')
      clean.samples.push({id:id(s.id,ids),groupId,name:name(s.name,group.names,'同组同层样本名',studyLayer(s.result)),createdAt,updatedAt,result:result(s.result,keys)})
    }
    if(legacy&&p.groups.length)for(const g of clean.groups)g.capacity=Math.max(12,members.get(g.id).names.size)
    return clean
  }
  if(book?.version===1)return {version:2,projects:[project(book,true)]}
  const withDefaults=book!=null&&Object.hasOwn(book,'outputDefaults')
  fields(book,withDefaults?['version','projects','outputDefaults']:['version','projects'])
  check(book.version===2&&Array.isArray(book.projects)&&book.projects.length>0,'实验数据版本不兼容或缺少项目。')
  const clean={version:2,projects:Array.from(book.projects,p=>project(p))}
  if(withDefaults){
    const defaults=book.outputDefaults
    fields(defaults,['pair','single','study'].filter(k=>Object.hasOwn(defaults??{},k)))
    clean.outputDefaults={}
    for(const [type,items] of Object.entries(defaults)){
      check(Array.isArray(items)&&items.length<=64&&Array.from(items).every(v=>
        text(v,40)&&v.trim()&&!/[\t\r\n\u0080-\u009f]/.test(v)),'默认输出设置格式错误。')
      clean.outputDefaults[type]=items.slice()
    }
  }
  return clean
}
