// Classic TIFF, one uncompressed strip, top-left origin. Store the measured
// maps at the original XY resolution, independently of all display controls.
function l2Maps(im){
 const {W,H,L,s,dz,reverse,ht,quality,confidence,proj,l2Settings}=im
 const offset=im.offset??0,N=W*H
 if(![W,H,L].every(v=>Number.isSafeInteger(v)&&v>0)||N>0x3ffff000||
    !(s>0&&dz>0&&Number.isFinite(s+dz+offset))||
    [ht,quality,confidence,proj].some(a=>a?.length!==N))throw Error('L2 测量图尺寸或标定无效。')
 const meta={
  layer:'L2',width:W,height:H,sourcePlanes:L,pixelSizeUm:s,zStepUm:dz,offsetUm:offset,
  reversedZ:!!reverse,projectionCenterUm:l2Settings?.depth,projectionThicknessUm:l2Settings?.thickness,
  localCorrections:l2Settings?.patches?.length,
  grid:'Original XY, full frame. Zero-based column x increases right, row y increases down. No display rotation or SAM clipping.',
  coordinates:'MGXM (um): X=(x-(width-1)/2)*pixelSizeUm, Y=((height-1)/2-y)*pixelSizeUm, Z=height map.',
  sourcePlane:'Zero-based, fractional: h=(sourcePlanes-1)/2-(Z-offsetUm)/zStepUm. Original plane = '+(reverse?'sourcePlanes-1-h':'h')+'.',
  projection:'Mean original fluorescence along the local L2 normal, in source intensity units. No display enhancement. Sampling may be shortened near a deeper interface.',
  heightDescription:'Corrected L2 interface Z in um, independent of projection center depth.',
  confidence:'0 = missing, 1-127 = low confidence, 128-255 = higher confidence. Relative evidence score, not a probability.',
  missing:'NaN in both float maps and 0 in confidence. A measured intensity of zero is valid.'
 }
 const encoder=new TextEncoder()
 function tiff(map,float){
  const bytes=N*(float?4:1),entries=16
  const desc=encoder.encode(JSON.stringify({map,...meta})+'\0')
  const res=8+2+entries*12+4,info=res+16,start=Math.ceil((info+desc.length)/4)*4
  const buf=new ArrayBuffer(start+bytes),v=new DataView(buf)
  const u16=(k,x)=>v.setUint16(k,x,true),u32=(k,x)=>v.setUint32(k,x,true)
  u16(0,0x4949);u16(2,42);u32(4,8);u16(8,entries)
  let p=10
  function tag(id,type,value,count=1){
   u16(p,id);u16(p+2,type);u32(p+4,count);u32(p+8,value);p+=12
  }
  tag(256,4,W);tag(257,4,H);tag(258,3,float?32:8);tag(259,3,1);tag(262,3,1)
  tag(270,2,info,desc.length);tag(273,4,start);tag(274,3,1);tag(277,3,1)
  tag(278,4,H);tag(279,4,bytes);tag(282,5,res);tag(283,5,res+8)
  tag(284,3,1);tag(296,3,3);tag(339,3,float?3:1)
  u32(p,0)
  // ResolutionUnit = cm, with exact input calibration also recorded above.
  // Keep both rational components in the positive signed range for ImageJ.
  const pxPerCm=10000/s,den=Math.floor(0x7fffffff/Math.max(pxPerCm,1))
  const num=Math.round(pxPerCm*den)
  if(!den||!num)throw Error('L2 测量图标定超出 TIFF 范围。')
  for(const at of [res,res+8]){u32(at,num);u32(at+4,den)}
  new Uint8Array(buf,info,desc.length).set(desc)
  return {buf,v,start}
 }
 const raw=tiff('projection',true),z=tiff('height',true),score=tiff('confidence',false)
 for(let j=0;j<N;j++){
  const h=ht[j],valid=quality[j]>0&&h>=0&&h<L-1&&Number.isFinite(proj[j])&&confidence[j]>0
  raw.v.setFloat32(raw.start+4*j,valid?proj[j]:NaN,true)
  z.v.setFloat32(z.start+4*j,valid?((L-1)/2-h)*dz+offset:NaN,true)
  score.v.setUint8(score.start+j,valid?confidence[j]:0)
 }
 return [['L2-projection.tif',raw.buf],['L2-height-um.tif',z.buf],['L2-confidence.tif',score.buf],
         ['L2-maps.json',encoder.encode(JSON.stringify(meta,null,2)+'\n').buffer]]
}
