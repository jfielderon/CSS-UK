'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'upload-intake.js'), 'utf8');

function boot() {
  let callback, options, timer, executeCount = 0, resetCount = 0, resets = 0;
  const requests = [], storage = new Map();
  const element = () => ({ disabled:false, hidden:true, setAttribute(){}, removeAttribute(){} });
  const submit = element(), status = element(), progress = element();
  const fields = { consent:{checked:true}, contact_name:{value:'Synthetic Test'}, contact_email:{value:'test@example.invalid'}, company_name:{value:'Synthetic Test Company'}, privacy_version:{value:'css-intake-privacy-v1'} };
  const form = {
    getAttribute(key){return key==='data-turnstile-sitekey'?'synthetic-public-key':null},
    querySelector(q){if(q==='[type="submit"]')return submit;if(q==='input[type="file"]')return {files:[]};const m=q.match(/\[name="([^"]+)"\]/);return m?fields[m[1]]||null:null},
    querySelectorAll(){return []}, reportValidity(){return true}, reset(){resets++},
    addEventListener(name,fn){assert.equal(name,'submit');callback=fn}
  };
  const document = { getElementById(id){return {'css-intake-form':form,'css-intake-status':status,'css-intake-progress':progress,'css-turnstile-widget':{}}[id]}, createElement(){return {}}, head:{appendChild(script){script.onload()}} };
  const window = {
    crypto:{randomUUID:()=> 'synthetic-idempotency-key-1234'},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    setTimeout(fn){timer=fn;return 1}, clearTimeout(){timer=null},
    turnstile:{render(el,o){options=o;return 0},execute(id){assert.equal(id,0);executeCount++},reset(id){assert.equal(id,0);resetCount++}}
  };
  class FormData { constructor(){this.fields=[]} append(...args){this.fields.push(args)} }
  class XMLHttpRequest {constructor(){this.upload={};this.headers={};requests.push(this)} open(){} setRequestHeader(k,v){this.headers[k]=v} send(body){this.body=body} }
  vm.runInNewContext(source,{document,window,FormData,XMLHttpRequest,Date,Math,JSON,Array});
  return {submit,status,requests,storage, get executes(){return executeCount},get resets(){return resets},get verificationResets(){return resetCount},
    click(){callback({preventDefault(){}})}, token(t='test-token'){options.callback(t)}, expire(){options['expired-callback']()}, timeout(){assert.ok(timer);timer()}, error(){options['error-callback']()}};
}

{
 const a=boot();a.click();assert.equal(a.executes,1);assert.equal(a.submit.disabled,true);
 a.click();assert.equal(a.executes,1);a.token();assert.equal(a.requests.length,1);
 const r=a.requests[0];assert.equal(r.timeout,60000);assert.ok(r.body.fields.some(x=>x[0]==='cf-turnstile-response'&&x[1]==='test-token'));
 assert.equal(a.verificationResets,0);r.ontimeout();assert.equal(a.submit.disabled,false);assert.equal(a.verificationResets,1);
 a.click();a.token('fresh-token');assert.equal(a.requests[1].headers['Idempotency-Key'],r.headers['Idempotency-Key']);
 const second=a.requests[1];second.status=201;second.responseText=JSON.stringify({status:'received',reference:'CSS-SYNTHETIC'});second.onload();
 assert.equal(a.resets,1);assert.equal(a.storage.size,0);assert.match(a.status.textContent,/CSS-SYNTHETIC/);
}
{
 const a=boot();a.click();a.timeout();assert.equal(a.submit.disabled,false);a.token();assert.equal(a.requests.length,0);
 a.click();assert.equal(a.executes,2);a.expire();assert.equal(a.submit.disabled,false);a.click();a.error();assert.equal(a.submit.disabled,false);
}
{
 const a=boot();a.click();a.token();const r=a.requests[0];r.status=409;r.responseText=JSON.stringify({code:'idempotency_payload_mismatch'});r.onload();
 assert.equal(a.storage.size,0);assert.equal(a.resets,0);assert.equal(a.submit.disabled,false);
}
console.log('PASS: intake verification, timeout/retry, duplicate prevention and successful reference handling');
