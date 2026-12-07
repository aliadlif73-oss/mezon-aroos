
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAI,SALES_AUDIO_PROMPT,makeSalesVoiceLink,voiceLinkState,salesAudioFile} from '../worker/sales-call-ai.js';
import {salesHTML} from '../worker/sales-ui.js';
import {readFileSync} from 'node:fs';

test('sales call AI prompt requires a faithful transcript and guarded B2B sales analysis',()=>{
 assert.match(SALES_AUDIO_PROMPT,/کلمه به کلمه/);
 assert.match(SALES_AUDIO_PROMPT,/اختراع نکن/);
 assert.match(SALES_AUDIO_PROMPT,/گرم.*پیگیری/);
 const n=normalizeAI(JSON.stringify({transcript:'بازاریاب: سلام وقت شما بخیر، میخواهم پلتفرم آینه را معرفی کنم. مشتری: لطفاً دمو بفرستید.',summary:'درخواست دمو',status:'گرم',objections:['قیمت'],needs:['دمو'],demo_requested:true,uncertain:false,next_action:'ارسال ویدیو',follow_up:'فردا'}));
 assert.equal(n.analysis.status,'گرم');assert.equal(n.analysis.demo_requested,true);
 assert.match(n.transcript,/بازاریاب/);
});
test('unverified or fabricated model output is not recorded as valid',()=>{
 assert.throws(()=>normalizeAI('not JSON'));
 assert.throws(()=>normalizeAI('{"transcript":""}'));
 const r=normalizeAI(JSON.stringify({transcript:'بازاریاب: سلام. مشتری: بعد از دیدن نمونه تصمیم میگیریم.',status:'certainty not in schema'}));
 assert.equal(r.analysis.status,'نامشخص');
});
test('sales panel has separate Telegram enrollment and scoped AI reports',()=>{
 assert.match(salesHTML,/اتصال به بات تلگرام/);
 assert.match(salesHTML,/\/api\/sales\/voice-link/);
 assert.match(salesHTML,/\/api\/sales\/calls/);
 const sql=readFileSync(new URL('../drizzle/0031_sales_call_ai.sql',import.meta.url),'utf8');
 assert.match(sql,/UNIQUE\(marketer_id, telegram_file_unique_id\)/);
 assert.match(sql,/CREATE TABLE IF NOT EXISTS sales_call_reports/);
});
test('one-time linking uses code hash in D1, never plaintext token',async()=>{
 const entries=[];
 const db={prepare(sql){return {bind(...args){return {run:async()=>{entries.push({sql,args});return {meta:{changes:1}}}}}}}};
 const rep={id:'marketer-a'};
 const env={TELEGRAM_BOT_TOKEN:'test-token',TELEGRAM_BOT_USERNAME:'ayneh_test_bot'};
 const out=await makeSalesVoiceLink(db,rep,env);
 assert.match(out.link,/^https:\/\/t\.me\/ayneh_test_bot\?start=v_[a-f0-9]{24}$/);
 assert.equal(entries.length,1);
 assert.equal(entries[0].args[0],rep.id);
 assert.notEqual(entries[0].args[1],out.link.split('v_')[1]);
 assert.equal(entries[0].args[1].length,64);
});
test('unexpired audio endpoint demands random 256-bit token and KV object',async()=>{
 const env={KV:{getWithMetadata:async()=>({value:new Uint8Array([79,103,103,83]),metadata:{mime:'audio/ogg'}})}};
 await assert.rejects(()=>salesAudioFile(new Request('https://ayneh-mezon.site/api/sales-audio/wrong'),env,'wrong'));
 const r=await salesAudioFile(new Request('https://ayneh-mezon.site/api/sales-audio/'+'a'.repeat(64)),env,'a'.repeat(64));
 assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'private,no-store');
 assert.equal(r.headers.get('Content-Type'),'audio/ogg');
});
