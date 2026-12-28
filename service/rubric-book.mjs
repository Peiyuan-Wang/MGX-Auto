// Shared by the local server and the offline editor. Return new objects so
// that editing one scope cannot mutate a saved snapshot or another scope.
export function emptyRubricBook() {
  const scopes={}
  for(const key of ['global','sam','noise','segmentation','lineage'])
    scopes[key]={allowEdits:true,rules:[]}
  return {version:1,scopes}
}

export function validateRubricBook(book) {
  const clean=emptyRubricBook()
  const names={global:'通用',sam:'SAM 选区',noise:'表面去噪',segmentation:'细胞分割',lineage:'亲子与分裂'}
  function exact(obj,fields) {
    return obj!==null && typeof obj==='object' && !Array.isArray(obj) &&
      Object.keys(obj).length===fields.length && fields.every(k=>Object.hasOwn(obj,k))
  }
  if(!exact(book,['version','scopes'])||book.version!==clean.version||
     !exact(book.scopes,Object.keys(clean.scopes)))
    throw Error('规则文件格式或版本不正确，请选择本程序导出的规则文件。')
  for(const key of Object.keys(clean.scopes)){
    const src=book.scopes[key], out=clean.scopes[key]
    if(!exact(src,['allowEdits','rules'])||typeof src.allowEdits!=='boolean'||!Array.isArray(src.rules))
      throw Error('「'+names[key]+'」的修改权限或规则列表格式不正确。')
    if(src.rules.length>8)throw Error('「'+names[key]+'」最多保留 8 条规则。')
    out.allowEdits=src.allowEdits
    for(const [i,rule] of src.rules.entries()){
      const where='「'+names[key]+'」第 '+(i+1)+' 条规则'
      if(!exact(rule,['enabled','text'])||typeof rule.enabled!=='boolean'||typeof rule.text!=='string')
        throw Error(where+'格式不正确。')
      const value=rule.text.replace(/\r\n?/g,'\n')
      if(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cs}]/u.test(value))
        throw Error(where+'含有无效字符，请重新输入。')
      const text=value.trim()
      if(!text||text.length>320)throw Error(where+'需填写 1 至 320 个字符。')
      out.rules.push({enabled:rule.enabled,text})
    }
  }
  return clean
}
