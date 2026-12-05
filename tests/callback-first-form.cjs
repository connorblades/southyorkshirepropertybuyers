// Callback-first offer form: the exact payload the browser sends when a seller
// submits step 1 only (postcode, name, phone, situation). Mock upstream only.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/../server.js','utf8');
let handler,forwarded;
const app={set(){},use(){},get(){},post(path,fn){if(path==='/api/submit')handler=fn},listen(){}};
const express=()=>app;express.json=()=>{};express.static=()=>{};
vm.runInNewContext(source,{require(name){if(name==='express')return express;if(name==='./build')return {};return require(name)},__dirname:__dirname+'/..',process:{env:{GHL_WEBHOOK:'https://mock.invalid'}},console:{log(){},warn(){},error(){}},URL,Date,Map,Set,AbortController,setTimeout,clearTimeout,fetch:async(url,opts)=>{forwarded=JSON.parse(opts.body);return {ok:true}}});
const step1={firstName:'Audit',lastName:'Test',phone:'07700 900123',address1:'S1 2AB',postcode:'S1 2AB',propertyType:'',timeline:'',situation:'Sale fallen through / broken chain',notes:'',_hp:'',_elapsed:9000,sourcePage:'get-offer',pageType:'form',leadSource:'website',adUserDataConsent:'unknown'};
let n=0;
async function submit(body){forwarded=null;let response;await handler({body,ip:'198.51.100.'+(++n),headers:{origin:'https://southyorkshirepropertybuyers.com'}},{json(v){response=v}});return response}
(async()=>{
  let r=await submit({...step1});
  assert.equal(r.ok,true); assert.notEqual(r.accepted,false,'phone-only callback is accepted');
  assert.equal(forwarded.email,undefined,'no blank email reaches the CRM');
  assert.equal(forwarded.situation,'Sale fallen through / broken chain','situation label unchanged');
  assert.equal(forwarded.address1,'S1 2AB');
  assert(forwarded.notes.includes('situation: Sale fallen through / broken chain'));

  r=await submit({...step1,writtenOfferRequested:true});
  assert.equal(r.accepted,false,'written offer without an email is not accepted'); assert.equal(forwarded,null);

  r=await submit({...step1,writtenOfferRequested:true,email:'audit@example.invalid',address1:'1 High Street, S1 2AB',timeline:'Within a month'});
  assert.notEqual(r.accepted,false); assert.equal(forwarded.email,'audit@example.invalid'); assert.equal(forwarded.writtenOfferRequested,true);

  r=await submit({...step1,phone:''});
  assert.equal(r.accepted,false,'no phone and no email is still rejected');
  console.log('PASS: callback-first form. Phone-only callback accepted without an email; written offer still needs one; situation label and postcode pass through unchanged. Mock upstream only.');
})().catch(e=>{console.error('FAIL',e.message);process.exit(1)});
