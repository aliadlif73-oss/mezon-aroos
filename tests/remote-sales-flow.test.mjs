import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {database,memoryBucket} from '../scripts/local-adapter.mjs';
import app from '../worker/index.js';
import {ownerPaymentCallback} from '../worker/sales-checkout.js';
import {usageAllowed} from '../worker/subscriptions.js';
const origin='https://sales-checkout-test.example';
const ownerHeaders={origin,'oai-authenticated-user-id':'owner-test','oai-authenticated-user-email':'owner@test'};
function fixture(){
 const DB=database();
 for(const f of readdirSync(new URL('../drizzle/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())DB.sql.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));
 return {DB,BUCKET:memoryBucket(),OWNER_EMAIL:'owner@test',TRUST_PLATFORM_IDENTITY:'true',APP_ORIGIN:origin,TELEGRAM_BOT_TOKEN:'bot:test',TELEGRAM_BOT_USERNAME:'ayneh_bot',TELEGRAM_WEBHOOK_SECRET:'secret'};
}
async function request(e,path,body,headers={}){
 const init={method:body===undefined?'GET':'POST',headers:{origin,...headers}};
 if(body!==undefined){init.headers['content-type']='application/json';init.body=JSON.stringify(body)}
 const r=await app.fetch(new Request(origin+path,init),e);
 return {status:r.status,data:await r.json().catch(()=>null),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
async function setup(){
 const e=fixture();
 const created=await request(e,'/api/sales/admin/create',{name:'زینب تست',username:'zeynabtest',password:'TestSecret12345!'},ownerHeaders);
 assert.equal(created.status,200,JSON.stringify(created));
 const login=await request(e,'/api/sales/login',{username:'zeynabtest',password:'TestSecret12345!'});
 assert.equal(login.status,200,JSON.stringify(login));
 return {e,cookie:{cookie:login.cookie}};
}
test('trial starts only after real profile and dress, expires in 72 hours and cannot be restarted',async()=>{
 const {e,cookie}=await setup();
 const created=await request(e,'/api/sales/salons/create',{slug:'trial-test',name:'مزون نمونه',profile:{city:'تهران'}},cookie);
 assert.equal(created.status,200,JSON.stringify(created));
 assert.equal(created.data.credits,0);
 assert.equal((await request(e,'/api/sales/salons/trial',{slug:'trial-test'},cookie)).status,409);
 const upd=await request(e,'/api/sales/salons/update',{slug:'trial-test',profile:{manager:'مدیر مزون',phone:'02122334455',city:'تهران',address:'تهران خیابان نمونه'}},cookie);
 assert.equal(upd.status,200,JSON.stringify(upd));
 const id=e.DB.sql.prepare("SELECT id FROM salons WHERE slug='trial-test'").get().id;
 e.DB.sql.prepare("INSERT INTO portfolio(id,salon_id,title,category,description,stylist,images,published,try_on,permission,created_at,line,sizes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
 .run(crypto.randomUUID(),id,'لباس تست','', '', '', '[]',1,1,1,Date.now(),'dress','[]');
 const trial=await request(e,'/api/sales/salons/trial',{slug:'trial-test'},cookie);
 assert.equal(trial.status,200,JSON.stringify(trial));
 assert.equal(trial.data.images,20);
 const row=e.DB.sql.prepare("SELECT settings,credit_limit FROM salons WHERE slug='trial-test'").get();
 assert.equal(row.credit_limit,20);
 const cfg=JSON.parse(row.settings);
 assert.equal(usageAllowed(cfg,trial.data.expires_at-1),true);
 assert.equal(usageAllowed(cfg,trial.data.expires_at),false);
 assert.equal((await request(e,'/api/sales/salons/trial',{slug:'trial-test'},cookie)).status,409);
 assert.equal(e.DB.sql.prepare("SELECT COUNT(*) n FROM credit_ledger WHERE salon_id=? AND method='sales-trial'").get(id).n,1);
});
test('marketer submits a bank claim but only authorized owner Telegram approval activates a subscription',async()=>{
 const {e,cookie}=await setup();
 assert.equal((await request(e,'/api/sales/salons/create',{slug:'paid-test',name:'مزون قراردادی'},cookie)).status,200);
 const rejected=await request(e,'/api/sales/salons/payment',{slug:'paid-test',plan_id:'one',amount:100,reference:'BANK-123456'},cookie);
 assert.equal(rejected.status,409,'wrong payment amount must be refused');
 const prices=await request(e,'/api/sales/pricing',undefined,cookie);
 const plan=prices.data.plans.find(x=>x.id==='one');
 const submit=await request(e,'/api/sales/salons/payment',{slug:'paid-test',plan_id:'one',amount:plan.price,reference:'BANK-123456'},cookie);
 assert.equal(submit.status,200,JSON.stringify(submit));
 assert.equal(submit.data.owner_notified,false,'no owner bot chat in fixture');
 const beforeHandover=await request(e,'/api/sales/salons/setup',{slug:'paid-test',device_ready:true,manager_trained:true,test_passed:true,handed_over:true},cookie);
 assert.equal(beforeHandover.status,409,'commercial handover requires owner-approved payment');
 const raw=e.DB.sql.prepare("SELECT settings,credit_limit FROM salons WHERE slug='paid-test'").get();
 assert.equal(raw.credit_limit,0);
 assert.equal(JSON.parse(raw.settings).subscription,undefined);
 const cb={id:'callback-1',data:'sp:ok:'+submit.data.id,message:{chat:{id:'777'}}};
 let sent=[];
 const send=async (env,platform,method,data)=>{sent.push({method,data});return {ok:true}};
 await ownerPaymentCallback({p:'telegram',env:e,db:e.DB},cb,send);
 assert.equal(e.DB.sql.prepare('SELECT status FROM sales_payment_requests WHERE id=?').get(submit.data.id).status,'pending','unregistered Telegram chats cannot approve');
 e.DB.sql.prepare('INSERT INTO owner_chats(platform,chat_id,created_at) VALUES(?,?,?)').run('telegram','777',Date.now());
 await ownerPaymentCallback({p:'telegram',env:e,db:e.DB},cb,send);
 const after=e.DB.sql.prepare("SELECT settings,credit_limit FROM salons WHERE slug='paid-test'").get();
 const cfg=JSON.parse(after.settings);
 assert.equal(cfg.subscription.status,'active');
 assert.equal(cfg.subscription.plan_id,'one');
 assert.equal(after.credit_limit,20);
 const done=await request(e,'/api/sales/salons/setup',{slug:'paid-test',device_ready:true,manager_trained:true,test_passed:true,handed_over:true,device_type:'لپ‌تاپ یا کامپیوتر'},cookie);
 assert.equal(done.status,200,JSON.stringify(done));
 assert.equal(e.DB.sql.prepare("SELECT bot_link_approved,stage FROM marketer_salons WHERE salon_id=(SELECT id FROM salons WHERE slug='paid-test')").get().bot_link_approved,1);
 assert.equal(e.DB.sql.prepare('SELECT status FROM sales_payment_requests WHERE id=?').get(submit.data.id).status,'approved');
 await ownerPaymentCallback({p:'telegram',env:e,db:e.DB},cb,send);
 assert.equal(e.DB.sql.prepare("SELECT COUNT(*) n FROM credit_ledger WHERE method='subscription'").get().n,1,'duplicate Telegram click cannot grant credits again');
 assert.equal((await request(e,'/api/sales/salons/trial',{slug:'paid-test'},cookie)).status,409,'cannot activate trial after purchase');
});
