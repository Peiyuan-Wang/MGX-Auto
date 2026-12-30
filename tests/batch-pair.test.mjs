import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const pairRawFiles=Function(readFileSync(new URL('../batch-pair.js',import.meta.url),'utf8')+
 '\nreturn pairRawFiles')()

function check(names){
 const files=names.map(name=>new File([],name))
 const rows=pairRawFiles(files),output=rows.flatMap(r=>[r.early,r.late]).filter(Boolean)
 assert.equal(output.length,files.length)
 for(const f of files)assert(output.includes(f))
 for(const r of rows){
  assert.equal(typeof r.name,'string')
  assert(r.name.trim()&&(r.early||r.late))
 }
 return rows.map(({name,early,late})=>[name,early&&early.name,late&&late.name])
}

test('bulk import retains source files in first-seen pair order, including a zero in the genotype',()=>{
 assert.deepEqual(check(['Col-0 24-1.tif','3-0h.czi','Col-0 0-2.tif','4_24.tiff',
  'Col-0 0-1.tif','4_0.TIF','3-24h.czi','Col-0 24-2.tif']),[
  ['Col-0 1','Col-0 0-1.tif','Col-0 24-1.tif'],
  ['3','3-0h.czi','3-24h.czi'],
  ['Col-0 2','Col-0 0-2.tif','Col-0 24-2.tif'],
  ['4','4_0.TIF','4_24.tiff']
 ])
})

test('mixed Chinese and English time labels, separators and extension variants are recognized',()=>{
 for(const [a,b] of [
  ['甲组（０小时）.TIF','甲组—２４Ｈ.CZI'],['时间点0_样本乙.tif','样本乙24小时.tiff'],
  ['0h_rep3.ome.tif','rep3-24 H.tif'],['A.T0.tif','a_T24.CZI'],
  ['实验组 0 時.tif','实验组 24小時.tif'],['Leaf_0 hrs.tif','LEAF 24 hours.tif'],
  ['24_0h.czi','24_24h.czi'],['0-7.tif','24_7.tif'],['01+WT0h.tif','01+WT24h.tif'],
  ['3-0h.tif','3_24.tif'],['Col-0 0-2.tif','Col-0 24h-2.tif']
 ]){
  const rows=check([b,a])
  assert.equal(rows.length,1,a)
  assert.deepEqual(rows[0].slice(1),[a,b])
 }
})

test('a clear unmatched time is kept on the correct side, plain filenames stay unpaired',()=>{
 assert.deepEqual(check([]),[])
 assert.deepEqual(check(['甲24h.tif','乙-0h.czi','sample.tif','sample.tiff']),[
  ['甲',null,'甲24h.tif'],['乙','乙-0h.czi',null],['sample','sample.tif',null],['sample','sample.tiff',null]
 ])
})

test('ambiguous matches never reuse, silently discard or arbitrarily pair images',()=>{
 for(const files of [
  ['A-0h.tif','a 0h.czi','A-24h.tif'],
  ['A-0h.tif','A-24h.tif','A-24.tif'],
  ['0h.tif','样本-24h.tif'],
  ['A-0h.tif','A-24h.tif','A-24h.tif'],
  ['A-0-0.tif','A-0-24.tif','A-24-0.tif'],
  ['X-0h-24h.tif','X-0h-0h.tif'],
  ['A-0h.tif','B-24h.tif'],
  ['S120h.tif','S124h.tif','S0.tif','S24.tif'],
  ['WT 2020.tif','WT 2024.tif','WT 240h.tif']
 ])assert.equal(check(files).length,files.length,files.join(', '))
})
