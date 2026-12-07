
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFollowupTime,defaultFollowupTime,whenLabel,followupKeys,outcomeKeys,followupLabel,followupGuidance,scheduleFollowup} from '../worker/sales-followups.js';
import {readFileSync} from 'node:fs';
test('explicit Tehran follow-up dates accept Jalali and Gregorian without guessing',()=>{
 const now=Date.UTC(2026,11,7,9);
 assert.equal(parseFollowupTime('۱۴۰۵/۰۹/۱۸ ۱۴:۳۰',now),Date.UTC(2026,11,9,11));
 assert.equal(parseFollowupTime('2026-12-09 14:30',now),Date.UTC(2026,11,9,11));
 assert.equal(defaultFollowupTime(1,10,now),Date.UTC(2026,11,8,6,30));
 assert.match(whenLabel(Date.UTC(2026,11,9,11)),/۱۴/);
});
test('bad dates never become a scheduled contact',()=>{
 const now=Date.UTC(2026,11,7,9);
 for(const d of ['1405/13/18 14:30','1405/09/35 14:30','2026-02-31 10:00','1405/09/18 04:00','1405/09/07 10:00','tomorrow sometime'])
  assert.throws(()=>parseFollowupTime(d,now),d);
});
test('inline keyboard forces contact outcome before selecting a due date',()=>{
 const id='12345678-9abc-4def-89ab-0123456789ab';
 const outcomes=JSON.stringify(outcomeKeys(id));
 assert.match(outcomes,/sf:r:thinking:12345678/);
 assert.match(outcomes,/sf:r:no_answer:12345678/);
 assert.match(outcomes,/sf:c:won:12345678/);
 assert.match(JSON.stringify(followupKeys(id)),/sf:custom:12345678/);
 assert.equal(followupLabel.demo,'ارسال دمو و پیگیری');
});
test('new schema tracks scheduled followups and all contact history',()=>{
 const sql=readFileSync(new URL('../drizzle/0033_sales_followups.sql',import.meta.url),'utf8');
 assert.match(sql,/next_followup_at INTEGER/);
 assert.match(sql,/reminder_sent_at INTEGER/);
 assert.match(sql,/sales_phone_history/);
 const source=readFileSync(new URL('../worker/sales-leads.js',import.meta.url),'utf8');
 assert.match(source,/status='followup' AND next_followup_at<=/);
 assert.match(source,/status IN \('active','awaiting_outcome'\)/);
 const telegram=readFileSync(new URL('../worker/telegram.js',import.meta.url),'utf8');
 assert.match(telegram,/handleFollowupCallback/);
 const server=readFileSync(new URL('../worker/server.js',import.meta.url),'utf8');
 assert.match(server,/tickSalesFollowups\(env\)/);
});

test('followup reminders and queue support direct rescheduling of owned leads',()=>{
 const source=readFileSync(new URL('../worker/sales-followups.js',import.meta.url),'utf8');
 const bot=readFileSync(new URL('../worker/sales-leads.js',import.meta.url),'utf8');
 assert.match(source,/sf:reschedule:/);
 assert.match(source,/followup_rescheduled/);
 assert.match(source,/status IN \('active','awaiting_outcome','followup'\)/);
 assert.match(bot,/action==='reschedule'/);
 assert.match(bot,/pending\.awaiting_lead_id/);
 assert.match(bot,/status IN \('active','awaiting_outcome','followup'\)/);
 assert.match(bot,/تغییر موعد پیگیری/);
 assert.match(followupGuidance.thinking,/۳ روز/);
 assert.match(followupGuidance.no_answer,/یک روز/);
});
