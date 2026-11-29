import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from '../worker/index.js';
// The coin jar (js/bank.js, worker/index.js daily): hourly coins pile up until collected.
// Runs the real Worker against in-memory sqlite. Run: node scripts/test-coin-jar.mjs
const DAY=86_400_000;
const db=new DatabaseSync(':memory:');
for(const file of readdirSync(new URL('../worker/migrations/',import.meta.url)).sort()) db.exec(readFileSync(new URL('../worker/migrations/'+file,import.meta.url),'utf8'));
let lock=Promise.resolve();
const DB={
  exec:async sql=>{db.exec(sql);return {};},
  prepare(sql) { let params=[];const statement={
    bind(...values){params=values;return statement;},
    async all(){return {results:db.prepare(sql).all(...params)};},
    async first(column){const r=db.prepare(sql).get(...params);return column?r?.[column]:r || null;},
    async run(){const r=db.prepare(sql).run(...params);return {success:true,meta:{changes:Number(r.changes)}};},
  };return statement;},
  batch(statements){
    const run=lock.then(async()=>{const out=[];for(const s of statements)out.push(await s.run());return out;});
    lock=run.catch(()=>{});
    return run;
  },
};
const env={DB,SITE_ORIGIN:'https://poke-pack.rip',ASSETS:{fetch:async request=>{
  const path=new URL(request.url).pathname;
  try{return new Response(readFileSync(new URL('..'+path,import.meta.url)),{headers:{'content-type':'application/json'}});}catch{return new Response('',{status:404});}
}}};
const now=Date.now();
function addUser(id,coins) {
  db.prepare('INSERT INTO users(id,name,handle,password_hash,color,created_at,last_played) VALUES(?,?,?,?,?,?,?)').run(id,id,id,'unused','gold',now-30*DAY,now);
  db.prepare('INSERT INTO sessions(id,user_id,created_at,expires_at) VALUES(?,?,?,?)').run('sid-'+id,id,now,now+3650*DAY);
  db.prepare('INSERT INTO profiles(user_id,coins,granted,created_at,binder,packs_opened) VALUES(?,?,?,?,?,?)').run(id,coins,coins,now-30*DAY,'[]',50);
}
async function request(path,method,body,id) {
  const res=await worker.fetch(new Request('https://poke-pack.rip'+path,{method,headers:{'content-type':'application/json',origin:'https://poke-pack.rip',cookie:'pp_sid=sid-'+id},...(body?{body:JSON.stringify(body)}:{})}),env);
  return {status:res.status,body:await res.json()};
}
const wallet=id=>db.prepare('SELECT coins,granted FROM profiles WHERE user_id=?').get(id);

// ---- Hourly bonus ----
import {jarState,jarHours,nextStreak,streakShare,HOUR_MS,WELCOME_HOURS,STREAK_TOP_DAYS} from '../js/bank.js';

// ---- The rules, pure ----
const T=Date.UTC(2026,10,29,12,0,0);
assert.equal(jarHours(1),24);
assert.equal(jarHours(24),24);
assert.equal(jarHours(25),27);
assert.equal(jarHours(200),48);
assert.equal(jarHours(3,1),48,'a prestige star counts as level 200');
{
  const j=jarState({lastDaily:null,now:T});
  assert.equal(j.hours,1,'never collected: one hour waits');
  assert.equal(j.total,100);
  assert.equal(j.newStart,T);
}
{
  const j=jarState({lastDaily:T-30*60_000,now:T});
  assert.equal(j.hours,0); assert.equal(j.total,0); assert.equal(j.msToNext,30*60_000);
}
{
  const j=jarState({lastDaily:T-(5*HOUR_MS+20*60_000),now:T});
  assert.equal(j.hours,5); assert.equal(j.total,500);
  assert.equal(j.newStart,T-20*60_000,'the part hour carries over');
  assert.equal(j.msToNext,40*60_000);
}
{
  const j=jarState({lastDaily:T-40*HOUR_MS,now:T});
  assert.equal(j.hours,24); assert.ok(j.full); assert.equal(j.newStart,T,'a full jar restarts now');
  assert.equal(j.welcome,0,'40 hours away is no welcome back');
}
{
  const j=jarState({lastDaily:T-4*24*HOUR_MS,level:30,now:T});
  assert.equal(j.rate,130); assert.equal(j.hours,27);
  assert.equal(j.welcome,WELCOME_HOURS*130,'away 4 days: a welcome-back gift');
  assert.ok(j.total<4*24*130,'being away always pays less than collecting every day');
}
// Streaks (UTC days)
const day=Math.floor(T/86_400_000);
assert.equal(nextStreak(0,null,T),1);
assert.equal(nextStreak(3,day,T),3,'twice in a day keeps the streak');
assert.equal(nextStreak(3,day-1,T),4);
assert.equal(nextStreak(9,day-2,T),1,'a missed day starts again');
assert.equal(streakShare(1),0);
assert.equal(streakShare(2),0.02);
assert.equal(streakShare(STREAK_TOP_DAYS),0.2);
assert.equal(streakShare(99),0.2);
{
  const j=jarState({lastDaily:T-10*HOUR_MS,streak:5,streakDay:day-1,now:T});
  assert.equal(j.streak,6); assert.equal(j.streakCoins,Math.round(1000*0.1)); assert.equal(j.total,1100);
}

// ---- The Worker ----
const jar=id=>db.prepare('SELECT coins,last_daily,bank_streak,bank_day FROM profiles WHERE user_id=?').get(id);
const setClock=(id,lastDaily,streak=0,bankDay=null)=>db.prepare('UPDATE profiles SET last_daily=?,bank_streak=?,bank_day=? WHERE user_id=?').run(lastDaily,streak,bankDay,id);

addUser('fresh',500);
let out=await request('/api/daily','POST',undefined,'fresh');
assert.equal(out.status,200,JSON.stringify(out.body));
assert.equal(out.body.amount,100); assert.equal(out.body.hours,1);
assert.equal(jar('fresh').coins,600);
assert.equal(jar('fresh').bank_streak,1);
assert.equal(out.body.save.jarStreak,1,'the save carries the streak');
out=await request('/api/daily','POST',undefined,'fresh');
assert.equal(out.status,400,'an empty jar pays nothing');
assert.match(out.body.error,/Nothing in the jar/);

addUser('sleeper',0);
const t0=Date.now();
setClock('sleeper',t0-(8*HOUR_MS+15*60_000));
out=await request('/api/daily','POST',undefined,'sleeper');
assert.equal(out.status,200);
assert.equal(out.body.amount,800,'eight hours piled up');
const kept=jar('sleeper').last_daily;
assert.ok(Math.abs(kept-(t0-15*60_000))<5,'the part hour is kept for the next coins');

addUser('idle',0);
setClock('idle',Date.now()-30*24*HOUR_MS);
out=await request('/api/daily','POST',undefined,'idle');
assert.equal(out.body.hours,24,'the jar stops at 24 hours');
assert.equal(out.body.welcome,WELCOME_HOURS*100);
assert.equal(out.body.amount,2400+600);
assert.equal((await request('/api/daily','POST',undefined,'idle')).status,400);

addUser('streaker',0);
const today=Math.floor(Date.now()/86_400_000);
setClock('streaker',Date.now()-10*HOUR_MS,4,today-1);
out=await request('/api/daily','POST',undefined,'streaker');
assert.equal(out.body.streak,5); assert.equal(out.body.streakCoins,Math.round(1000*0.08)); assert.equal(out.body.amount,1080);
assert.equal(jar('streaker').bank_day,today);

// Two collects at once pay once.
addUser('race',0);
setClock('race',Date.now()-3*HOUR_MS);
const both=await Promise.all([request('/api/daily','POST',undefined,'race'),request('/api/daily','POST',undefined,'race')]);
assert.equal(both.filter(r=>r.status===200).length,1,'only one collect pays');
assert.equal(jar('race').coins,300);

// Signed out gets nothing.
const anon=await worker.fetch(new Request('https://poke-pack.rip/api/daily',{method:'POST',headers:{origin:'https://poke-pack.rip'}}),env);
assert.equal(anon.status,401);

// A guest save carried into sign-up can't bring an old jar clock: at most one hour waits, as for any new account.
{
  const res=await worker.fetch(new Request('https://poke-pack.rip/api/auth/signup',{method:'POST',headers:{'content-type':'application/json',origin:'https://poke-pack.rip'},
    body:JSON.stringify({name:'claimer',handle:'claimer',password:'hunter22',color:'gold',birthYear:1995,birthMonth:5,agree:true,
      localSave:{coins:25,collection:{},lastDaily:0,createdAt:0,packsOpened:0}})}),env);
  assert.equal(res.status,201,await res.clone().text());
  const sid=/pp_sid=([^;]+)/.exec(res.headers.get('set-cookie')||'')[1];
  const row=db.prepare("SELECT p.last_daily FROM profiles p JOIN users u ON u.id=p.user_id WHERE u.handle='claimer'").get();
  assert.ok(row.last_daily>=Date.now()-HOUR_MS-5000,'the claimed clock starts at most an hour back');
  const got=await worker.fetch(new Request('https://poke-pack.rip/api/daily',{method:'POST',headers:{origin:'https://poke-pack.rip',cookie:'pp_sid='+sid}}),env);
  const body=await got.json();
  assert.equal(got.status,200,JSON.stringify(body)); assert.equal(body.hours,1); assert.equal(body.welcome,0,'no welcome-back gift on a new account');
}

console.log('coin jar tests passed: cap, carry-over, level cap, streak, welcome back, races, empty jar, sign-up claim');
