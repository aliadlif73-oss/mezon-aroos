// Safe duration extraction from M4A/MP4 movie header. Telegram sometimes returns duration=0
// for legitimate uploaded M4A files. All offsets are bounded and read as big-endian.
export function mp4DurationSeconds(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const len=bytes.byteLength;
  if(len<24)return null;
  const u32=i=>v.getUint32(i,false);
  const ascii=i=>String.fromCharCode(bytes[i],bytes[i+1],bytes[i+2],bytes[i+3]);
  function scan(start,end,depth){
    if(depth>5)return null;
    for(let i=start;i+8<=end;){
      let size=u32(i),head=8;
      if(size===1){if(i+16>end)return null;const big=BigInt(u32(i+8))*4294967296n+BigInt(u32(i+12));if(big>BigInt(Number.MAX_SAFE_INTEGER))return null;size=Number(big);head=16}
      else if(size===0)size=end-i;
      if(size<head||size>end-i)return null;
      const type=ascii(i+4);
      if(type==='mvhd'){
        const o=i+head;
        if(o+20>i+size)return null;
        const version=bytes[o];
        let timescale,duration;
        if(version===0){if(o+20>i+size)return null;timescale=u32(o+12);duration=u32(o+16)}
        else if(version===1){if(o+32>i+size)return null;timescale=u32(o+20);duration=Number(BigInt(u32(o+24))*4294967296n+BigInt(u32(o+28)))}
        else return null;
        if(timescale>0&&Number.isSafeInteger(duration)&&duration>0){
          const seconds=Math.ceil(duration/timescale);
          return seconds>0&&seconds<=24*3600?seconds:null;
        }
      }
      if(['moov','trak','mdia'].includes(type)){
        const found=scan(i+head,i+size,depth+1);
        if(found!==null)return found;
      }
      i+=size;
    }
    return null;
  }
  return scan(0,len,0);
}
