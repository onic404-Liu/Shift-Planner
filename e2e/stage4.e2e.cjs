const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const pg=await b.newPage({viewport:{width:1400,height:820}});
const errs=[];pg.on('pageerror',e=>errs.push(e.message));pg.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
await pg.goto(process.env.URL||'http://localhost:5288/');await pg.waitForSelector('[data-pos=L5-M] [data-emp]');
const at=p=>pg.$eval(`[data-pos="${p}"]`,e=>e.querySelector('[data-emp]')?.dataset.emp||(e.querySelector('.empty')?'EMPTY':'DOWN'));
const toast=async()=>{await pg.waitForTimeout(300);return pg.$eval('.toast',e=>e.textContent)};
const btn=t=>pg.click(`button:text-is("${t}")`);
async function drag(from,to){const a=await (await pg.$(from)).boundingBox();const c=await (await pg.$(to)).boundingBox();
 await pg.mouse.move(a.x+20,a.y+12);await pg.mouse.down();await pg.mouse.move(a.x+40,a.y+40,{steps:4});await pg.mouse.move(c.x+c.width/2,c.y+c.height/2,{steps:10});await pg.mouse.up();await pg.waitForTimeout(300)}
// 1. nobody in pool: auto reports the gap
await btn('自動排班');console.log('1 auto, no spare:',await toast());
// 2. Ivy to pool, then auto puts her back at her usual seat, L2-M stays empty
await drag('[data-pos=L5-M] [data-emp]','[data-zone=pool]');console.log('2a Ivy in pool, L5-M =',await at('L5-M'));
await btn('自動排班');console.log('2b after auto L5-M =',await at('L5-M'),'| L2-M =',await at('L2-M'),'|',await toast());
// 3. undo
await btn('復原');console.log('3 undo -> L5-M =',await at('L5-M'),'| pool =',await pg.$$eval('[data-zone=pool] [data-emp]',e=>e.length));
await btn('復原');await btn('復原');console.log('3b more undo:',await toast());
// 4. template dialog
await btn('模板');await pg.waitForSelector('.mbox');
await pg.selectOption('select[aria-label="套用範圍"]','14');await btn('預覽');await pg.waitForSelector('.pv');
console.log('4 preview rows:',await pg.$$eval('.pv tbody tr',r=>r.map(x=>x.innerText.replace(/\s+/g,' '))));
await pg.screenshot({path:'tpl.png'});
await pg.fill('input[aria-label="模板名稱"]','3 號線停機配置');await btn('儲存');await pg.waitForTimeout(300);
console.log('4b templates:',await pg.$$eval('select[aria-label="選擇模板"] option',o=>o.map(x=>x.textContent)));
await pg.selectOption('select[aria-label="套用範圍"]','1');await btn('套用');await pg.waitForTimeout(300);
console.log('4c apply:',await pg.$eval('.toast',e=>e.textContent),'| modal closed:',!(await pg.$('.mbox')));
await btn('模板');await pg.waitForSelector('.mbox');
console.log('4d delete std blocked?',await pg.$$eval('.mbox button',b=>b.map(x=>x.textContent).includes('刪除')));
await pg.selectOption('select[aria-label="選擇模板"]',{label:'3 號線停機配置'});await btn('刪除');await pg.waitForTimeout(300);
console.log('4e after delete:',await pg.$$eval('select[aria-label="選擇模板"] option',o=>o.map(x=>x.textContent)));
console.log('errors:',JSON.stringify(errs));await b.close()})();
