import test from 'node:test';
import assert from 'node:assert/strict';
import {mp4DurationSeconds} from '../worker/audio-duration.js';
const atom=(type,data)=>{
 const arr=new Uint8Array(8+data.length),view=new DataView(arr.buffer);
 view.setUint32(0,arr.length,false);
 for(let i=0;i<4;i++)arr[4+i]=type.charCodeAt(i);
 arr.set(data,8);
 return arr;
};
test('reads standard M4A mvhd version zero duration',()=>{
 const data=new Uint8Array(100),v=new DataView(data.buffer);
 v.setUint32(12,1000,false);v.setUint32(16,90123,false);
 const moov=atom('moov',atom('mvhd',data));
 assert.equal(mp4DurationSeconds(moov),91);
});
test('reads version one 64-bit M4A duration',()=>{
 const data=new Uint8Array(110),v=new DataView(data.buffer);
 data[0]=1;v.setUint32(20,48000,false);v.setUint32(28,48000*180,false);
 const moov=atom('moov',atom('mvhd',data));
 assert.equal(mp4DurationSeconds(moov),180);
});
test('rejects broken or unparseable audio safely',()=>{
 assert.equal(mp4DurationSeconds(new Uint8Array(9)),null);
 assert.equal(mp4DurationSeconds(atom('moov',new Uint8Array([2,3]))),null);
 assert.equal(mp4DurationSeconds(atom('free',new Uint8Array(32))),null);
});
