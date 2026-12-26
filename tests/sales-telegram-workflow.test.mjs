import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {database,memoryBucket} from '../scripts/local-adapter.mjs';
import {salesBotMessage,salesBotCallback} from '../worker/sales-telegram.js';
import {ownerPaymentCallback} from '../worker/sales-checkout.js';
import {subscriptionState,trialState} from '../worker/subscriptions.js';
const migrations=readdirSync(new URL('../drizzle/',import.meta.url)).filter(f=>f.endsWith('.sql')).sort();
function fixture(){
 const DB=database();for(const p of migrations)DB.sql.exec(readFileSync(new URL('../drizzle/'+p,import.meta.url),'utf8'));
 const env={DB,BUCKET:memoryBucket(),APP_ORIGIN:'https://ayneh-mezon.site',TELEGRAM_BOT_TOKEN:'bot:fake',TELEGRAM_BOT_USERNAME:'ayneh_bot'};
 const id=crypto.randomUUID();DB.sql.prepare('INSERT INTO marketers(id,name,username,password_salt,password_hash,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)').run(id,'زینب تست','zeynab','test','hashed',Date.now(),Date.now());
 DB.sql.prepare('INSERT INTO sales_call_bot_links(marketer_id,chat_id,linked_at) VALUES(?,?,?)').run(id,'777',Date.now());
 const sent=[];const ctx={p:'telegram',chat:'777',env,db:DB,say:async(msg,extra)=>{sent.push({msg,extra})}};
 return {env,DB,ctx,sent,rep:{id,name:'زینب تست'}};
}
async function cb(ctx,action){return salesBotCallback(ctx,{id:'cb',data:action,message:{chat:{id:ctx.chat}},from:{id:Number(ctx.chat)}})}
test('Telegram-only marketer wizard creates a salon with zero credits; direct purchase is available without trial',async()=>{
 const {env,DB,ctx,sent,rep}=fixture(),original=globalThis.fetch;
 globalThis.fetch=async(url)=>({ok:true,json:async()=>({ok:true,result:{}})});
 try{
  assert.equal(await salesBotMessage(ctx,{text:'/menu'},'/menu',rep),true);
  await salesBotMessage(ctx,{text:'/new'},'/new',rep);
  const values=['مزون نمونه تست','خانم احمدی','09121234567','تهران','خیابان ولیعصر','/skip','/skip','/skip'];
  for(const v of values)assert.equal(await salesBotMessage(ctx,{text:v},v,rep),true);
  const salon=DB.sql.prepare('SELECT * FROM salons WHERE name=?').get('مزون نمونه تست');
  assert.ok(salon);assert.equal(salon.credit_limit,0);assert.equal(JSON.parse(salon.settings).sales_trial_pending,true);
  assert.equal(JSON.parse(salon.settings).sales_trial,undefined);
  assert.ok(sent.some(x=>x.msg.includes('خرید')&&x.msg.includes('آزمایش')));
  await cb(ctx,'sr:pay:'+salon.id.slice(0,8));
  await cb(ctx,'sr:plan:'+salon.id.slice(0,8)+':one');
  await salesBotMessage(ctx,{text:'TRACK-123456'},'TRACK-123456',rep);
  await salesBotMessage(ctx,{text:'/skip'},'/skip',rep);
  const pay=DB.sql.prepare('SELECT * FROM sales_payment_requests').get();
  assert.ok(pay);assert.equal(pay.status,'pending');
  const before=DB.sql.prepare('SELECT * FROM salons WHERE id=?').get(salon.id);
  assert.equal(before.credit_limit,0);
  assert.equal(subscriptionState(JSON.parse(before.settings)).active,false);
  assert.equal(DB.sql.prepare('SELECT COUNT(*) n FROM credit_ledger WHERE salon_id=?').get(salon.id).n,0);
  // An unauthorized Telegram chat may not approve the payment.
  const noop=async()=>({ok:true});
  await ownerPaymentCallback({db:DB,p:'telegram',env},{id:'cb',data:'sp:ok:'+pay.id,message:{chat:{id:'777'}}},noop);
  assert.equal(DB.sql.prepare('SELECT status FROM sales_payment_requests').get().status,'pending');
  DB.sql.prepare('INSERT INTO owner_chats(platform,chat_id,created_at) VALUES(?,?,?)').run('telegram','999',Date.now());
  await ownerPaymentCallback({db:DB,p:'telegram',env},{id:'cb',data:'sp:ok:'+pay.id,message:{chat:{id:'999'}}},noop);
  assert.equal(DB.sql.prepare('SELECT status FROM sales_payment_requests').get().status,'approved');
  const after=DB.sql.prepare('SELECT * FROM salons WHERE id=?').get(salon.id);
  assert.equal(after.credit_limit,20);assert.equal(subscriptionState(JSON.parse(after.settings)).active,true);
  assert.equal(trialState(JSON.parse(after.settings)).exists,false);
 }finally{globalThis.fetch=original}
});
test('Telegram bot trial is optional and once-only; no remote handover before payment',async()=>{
 const {env,DB,ctx,rep}=fixture(),old=globalThis.fetch;
 globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,result:{}})});
 try{
  await salesBotMessage(ctx,{text:'/new'},'/new',rep);
  for(const v of ['مزون دوم تست','خانم مدیر','02122334455','قم','خیابان نمونه','/skip','/skip','/skip'])await salesBotMessage(ctx,{text:v},v,rep);
  const salon=DB.sql.prepare('SELECT * FROM salons WHERE name=?').get('مزون دوم تست');
  const id=salon.id.slice(0,8);
  await cb(ctx,'sr:trial:'+id);
  assert.equal(DB.sql.prepare('SELECT credit_limit FROM salons WHERE id=?').get(salon.id).credit_limit,0,'trial requires at least one portfolio dress');
  DB.sql.prepare("INSERT INTO portfolio(id,salon_id,title,category,description,stylist,images,published,try_on,permission,created_at,line,sizes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").run(crypto.randomUUID(),salon.id,'لباس نمونه','','','','[]',1,1,1,Date.now(),'dress','[]');
  await cb(ctx,'sr:trial:'+id);
  const activated=DB.sql.prepare('SELECT * FROM salons WHERE id=?').get(salon.id);
  assert.equal(activated.credit_limit,20);
  assert.equal(trialState(JSON.parse(activated.settings)).active,true);
  await cb(ctx,'sr:trial:'+id);
  assert.equal(DB.sql.prepare("SELECT COUNT(*) n FROM credit_ledger WHERE salon_id=? AND method='sales-trial'").get(salon.id).n,1);
  await cb(ctx,'sr:setupset:'+id+':handed_over');
  assert.equal(DB.sql.prepare('SELECT handed_over FROM sales_remote_setup WHERE salon_id=?').get(salon.id),undefined);
 }finally{globalThis.fetch=old}
});
