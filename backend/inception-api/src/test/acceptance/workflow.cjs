// Run only with an isolated application and a disposable PostgreSQL cluster.
if(process.env.IOS_TEST_DATABASE!=='disposable')throw Error('Set IOS_TEST_DATABASE=disposable for a test instance');
const emergency=process.argv.includes('--emergency');
const assert=require("node:assert/strict");
const {execFileSync}=require('node:child_process');
const sql=q=>execFileSync('psql',['-h','127.0.0.1','-p','25437','-U','uc','-d','postgres','-qtA','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const key='uc'+Date.now(),users={};
async function call(who,path,body,method=body?'POST':'GET',expected=200){
 const res=await fetch('http://127.0.0.1:28081/api/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+users[who]},body:JSON.stringify(body)});
 const text=await res.text();
 if(res.status!==expected)throw Error([who,path,res.status,text.slice(0,320)].join(' '));
 return text?JSON.parse(text):{};
}
async function run(){
 for(const role of ['organizer','customer','architect','chemist','impersonator','extractor']){
 const u=await call('', 'auth/register',{role,login:key+role,password:'Test12345',fullName:'Test '+role},'POST',201); users[role]=u.accessToken;
 }
 const o='organizer',c='customer',a='architect',h='chemist',m='impersonator';
 const f={name:key,description:'Test',plannedDate:'2099-12-01',targetFullName:'Test Person',targetBirthDate:'1999-02-01',targetDescription:'Test',targetBehavior:'Test',goal:'training',desiredResult:'result',successCriteria:'pass',organization:'Test',organizerLogin:key+o};
 const create=()=>call(c,'requests?submit=true',f,'POST',201);
 let r=await create(), path='requests/'+r.id;
 let updated=await call(c,path,{...f,revision:r.revision,description:'changed'},'PUT');
 await call(c,path,{...f,revision:r.revision},'PUT',400);
 await call(c,path+'/withdraw?revision='+updated.revision,{});await call(o,path+'/approve',{revision:updated.revision},'POST',400);
 console.log('withdraw + stale edit OK');
 r=await create();
 let tpl;
 if(emergency){
 const admin='extractor';
 sql("update users set role_id=(select id from roles where code='admin') where login='"+key+admin+"'");
 const org=await call(admin,'organizations',{name:key,code:key,email:'test@demo.org',contact:'demo',description:'demo',active:true});
 const base='organizations/'+org;
 await call(admin,base+'/members',{login:key+o,active:true},'PUT');
 const t=base+'/templates';tpl=await call(admin,t,{name:'Test',goal:'training',roles:[{id:'A',role:a},{id:'H',role:h},{id:'M',role:m}],levels:[
 {id:'L',name:'test',goal:'Test',participants:['A','H','M'],events:[{name:'Event',participants:['A']}],sedation:[{participant:'H',compound:'demo',method:'demo',dosage:1,durationHours:1}],scenarios:[{name:'Demo',trigger:'trigger',expectedResult:'Test',participants:['M']}]}
 ]});
 await call(admin,t+'/'+tpl+'/publish?revision=0',{});
 await call(o,'requests/'+r.id+'/approve',{revision:r.revision,templateId:tpl,version:2},'POST',400);
 }
 const op=(await call(o,'requests/'+r.id+'/approve',{revision:r.revision,templateId:tpl,version:tpl?1:undefined})).operation;
 const p='operations/'+op.id+'/',w='workflow/'+op.id;
 const ids=[];
 for(const role of [a,h,m,'extractor'])ids.push((await call(o,p+'participants',{login:key+role,role},'POST',201)).id);
 if(emergency){
 await call('extractor','organizations/'+(await call('extractor','organizations'))[0].id+'/members',{login:key+o,active:false},'PUT');
 await call(o,w+'/assign',{slots:{A:ids[0],H:ids[1],M:ids[2]}});
 await call(o,p+'status',{status:'planning'},'PATCH');
 await call(a,p+'architecture/fix',{});
 console.log('template copy after revocation OK');
 }else{
 await call(o,p+'status',{status:'planning'},'PATCH');
 const l=await call(a,p+'dream-levels',{name:'Level',goal:'Test',participantIds:ids},'POST',201);
 await call(o,p+'participants/'+ids[0],undefined,'DELETE',400);
 await call(a,p+'architecture/fix',{});
 await call(h,p+'sedation-configs',{levelId:l.id,participantId:ids[1],compound:'demo',dosage:1,durationHours:1,method:'demo'},'POST',201);
 await call(m,p+'scenarios',{levelId:l.id,name:'Test',trigger:'Test',expectedResult:'Test',participantIds:[ids[2]]},'POST',201);
 }
 await call(h,p+'sedation/fix',{});await call(m,p+'scenarios/fix',{});
 await call(o,p+'status',{status:'ready'},'PATCH');
 await call(o,w+'/revise',{section:'sedation',comment:'test'});
 await call(h,p+'sedation/fix',{});await call(o,p+'status',{status:'ready'},'PATCH');
 console.log('planning OK');
 await call(o,p+'launch/begin',{});
 for(const id of ids)await call(h,p+'launch/pasiv/'+id+'/connect',{});
 await call(h,p+'launch/advance-step',{});await call(h,p+'launch/confirm-sedation',{});
 await call(o,p+'launch/execute',{});
 await call(o,w+'/signal',{online:false,delay:0});
 const incident=(await call(o,w+'/monitor')).incidents[0];
 if(emergency){
 await call(o,w+'/emergency',{comment:'test'});
 assert.equal((await call(o,w)).status,'running');
 await call(o,w+'/signal',{online:true,delay:0});
 await call(o,w+'/emergency',{comment:'test'});
 assert.equal((await call(o,w)).status,'emergency');
 await call(o,w+'/assign-risk',{incident:incident.id,responsible:(await call(o,w)).ownerId});
 await call(o,w+'/decision',{incident:incident.id,decision:'closed',comment:'ok'});

 }else{
 await call(o,w+'/signal',{online:true,delay:0});
 await call(o,w+'/pause',{comment:'test'});
 await call(o,w+'/assign-risk',{incident:incident.id,responsible:(await call(o,w)).ownerId});
 await call(o,w+'/decision',{incident:incident.id,decision:'closed',comment:'ok'});
 await call(o,w+'/resume',{comment:'test'});
 await call(o,w+'/finish',{comment:'ok'},'POST',400);
 await call(h,w+'/confirm',{});await call(o,w+'/finish',{comment:'ok'});
 await call(o,w+'/archive',{},'POST',400);
 }
 await call(o,w+'/report',{conclusion:'ok',assessment:'ok'});
 assert.equal((await call(c,'workflow/reports'))[0].internal,undefined);
 await call(o,w+'/archive',{});assert.equal((await call(o,'operations')).length,0);
 assert.equal((await call(o,'workflow/archive')).length,1);
 await call(c,w,undefined,'GET',403);await call(o,w+'/restore',{});
 assert.equal((await call(o,w)).status,emergency?'emergency':'completed');console.log('workflow OK');
}
run().catch(e=>{console.error(e);process.exitCode=1})
