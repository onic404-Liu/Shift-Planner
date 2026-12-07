const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const pg=await b.newPage({viewport:{width:1400,height:820}});
const errs=[];pg.on('pageerror',e=>errs.push('PAGE '+e.message));pg.on('console',m=>{if(m.type()==='error')errs.push('CONSOLE '+m.text())});
const log=(...a)=>console.log(...a);
await pg.goto('http://localhost:5199');await pg.waitForSelector('.bd5');
await pg.fill('input[type=date]','2026-12-07');await pg.waitForSelector('[data-pos=L1-M] [data-emp]');
const at=async p=>pg.$eval(`[data-pos="${p}"]`,e=>e.querySelector('[data-emp]')?.dataset.emp||(e.querySelector('.empty')?'EMPTY':e.querySelector('.downtxt')?'DOWN':null));
log('initial L1-M,L1-P:',await at('L1-M'),await at('L1-P'));
async function drag(from,toSel){const a=await (await pg.$(from)).boundingBox();const c=await (await pg.$(toSel)).boundingBox();
 await pg.mouse.move(a.x+20,a.y+12);await pg.mouse.down();await pg.mouse.move(a.x+40,a.y+40,{steps:4});await pg.mouse.move(c.x+c.width/2,c.y+c.height/2,{steps:10});await pg.mouse.up();await pg.waitForTimeout(400)}
// 1 swap
await drag('[data-pos=L1-M] [data-emp]','[data-pos=L1-P]');
log('after swap:',await at('L1-M'),await at('L1-P'));
// 2 leave: drag Tom (L3-M) to 病假
await drag('[data-pos=L3-M] [data-emp]','[data-zone="leave:病假"]');
log('L3-M after leave:',await at('L3-M'),'| 病假 zone:',await pg.$eval('[data-zone="leave:病假"]',e=>e.innerText.replace(/\n/g,' ')));
log('issues:',await pg.$$eval('.iss .it',e=>e.map(x=>x.textContent)));
// 3 stop machine
await pg.click('[data-pos=CASE] .mini-btn');await pg.waitForTimeout(300);
log('CASE after stop:',await at('CASE'),'| pool:',await pg.$$eval('[data-zone=pool] [data-emp]',e=>e.length));
await pg.screenshot({path:'web1.png'});
// 4 reload persistence
await pg.reload();await pg.waitForSelector('.bd5');await pg.fill('input[type=date]','2026-12-07');await pg.waitForTimeout(600);
log('after reload L1-M,L1-P,L3-M,CASE:',await at('L1-M'),await at('L1-P'),await at('L3-M'),await at('CASE'));
log('status chip:',await pg.$eval('.chip',e=>e.textContent));
// 5 fill gap from pool: select L3-M gap
await pg.click('[data-pos=L3-M] .empty');await pg.waitForTimeout(200);
log('fill panel:',await pg.$eval('.fixp',e=>e.innerText.replace(/\n/g,' | ').slice(0,160)));
// 6 publish then edit
await pg.click('button.pri');await pg.waitForTimeout(400);log('after publish:',await pg.$eval('.chip',e=>e.textContent));
await pg.click('[data-pos=CASE] .mini-btn');await pg.waitForTimeout(400);log('after edit:',await pg.$eval('.chip',e=>e.textContent));
// 7 plan view
await pg.click('a[href="#plan"]');await pg.waitForSelector('.cal');
log('plan first row:',await pg.$eval('.cal tbody tr',e=>e.innerText.replace(/\s+/g,' ')));
await pg.click('[data-cell="2026-12-08-N"]');await pg.waitForSelector('.bd5');await pg.waitForTimeout(500);
log('opened 12/8 night crew:',await pg.$eval('.crew',e=>e.textContent));
await b.close();log('errors:',JSON.stringify(errs))})();
