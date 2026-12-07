
import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalPhone,normalizeLead,importPhoneLeads,keyboard,recordedKeyboard} from '../worker/sales-leads.js';
import {salesLeadsAdminHTML} from '../worker/sales-leads-ui.js';
import {readFileSync} from 'node:fs';
test('phone queue normalizes Iranian mobile and landline forms',()=>{
 assert.equal(canonicalPhone('۰۹۱۲ ۳۴۵ ۶۷۸۹'),'09123456789');
 assert.equal(canonicalPhone('+989123456789'),'09123456789');
 assert.equal(canonicalPhone('00989123456789'),'09123456789');
 assert.equal(canonicalPhone('02188776655'),'02188776655');
 assert.throws(()=>canonicalPhone('123456'),/شماره/);
 assert.equal(normalizeLead({phone:'09123456789',salon_name:'مزون رویال',contact_name:'خانم رضایی'}).contact_name,'خانم رضایی');
 assert.throws(()=>normalizeLead({phone:'09123456789',salon_name:''}));
});
test('import deduplicates rows and ignores invalid phones without claiming another agent',async()=>{
 const inserted=[],db={prepare(sql){return{bind(...params){return{first:async()=>({id:'m1'}),run:async()=>{inserted.push({sql,params});return{meta:{changes:1}}}}}}}};
 const results=await importPhoneLeads(db,'m1',[
 {phone:'09123456789',salon_name:'مزون رویال',contact_name:'خانم رضایی'},
 {phone:'+989123456789',salon_name:'مزون رویال'},
 {phone:'xyz',salon_name:'مزون آخر'},
 {phone:'02188776655',salon_name:'مزون تهران'}
 ]);
 assert.equal(results.imported,2);assert.equal(results.errors.length,2);
 assert.equal(inserted.length,2);
 assert(inserted.every(x=>x.params.includes('m1')));
});
test('lead action buttons target exact lead and show telephone-next action',()=>{
 const kb=keyboard(true,'01234567-abcd-efab-abcd-123456789012');
 assert.match(JSON.stringify(kb),/sl:note:01234567/);
 assert.match(JSON.stringify(kb),/sl:noanswer:01234567/);
 assert.match(JSON.stringify(kb),/sl:invalid:01234567/);
 assert.match(JSON.stringify(recordedKeyboard('01234567-abcd-efab-abcd-123456789012')),/sf:r:thinking:01234567/);
 assert.doesNotMatch(JSON.stringify(recordedKeyboard('01234567-abcd-efab-abcd-123456789012')),/sl:next/);
});
test('admin upload is a protected separate owner-only route and uses scoped sales endpoints',()=>{
 assert.match(salesLeadsAdminHTML,/\/api\/sales\/admin\/phone-leads/);
 assert.match(salesLeadsAdminHTML,/\.csv/);
 const sql=readFileSync(new URL('../drizzle/0032_sales_phone_leads.sql',import.meta.url),'utf8');
 assert.match(sql,/phone TEXT NOT NULL UNIQUE/);
 assert.match(sql,/phone_lead_id/);
 const index=readFileSync(new URL('../worker/index.js',import.meta.url),'utf8');
 assert.match(index,/await owner\(request,env\)/);
});

test('standalone admin page embeds syntactically valid client-side JS',()=>{const match=salesLeadsAdminHTML.match(/<script>([\s\S]*?)<\/script>/);assert(match);assert.doesNotThrow(()=>new Function(match[1]));});
