const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const pg=await b.newPage({viewport:{width:1400,height:820}});
const errs=[];pg.on('pageerror',e=>errs.push(e.message));
await pg.goto(process.env.URL||'http://localhost:5288/');await pg.waitForSelector('[data-pos=L3-M] [data-emp]');
async function drag(from,to){const a=await (await pg.$(from)).boundingBox();const c=await (await pg.$(to)).boundingBox();
 await pg.mouse.move(a.x+20,a.y+12);await pg.mouse.down();await pg.mouse.move(a.x+40,a.y+40,{steps:4});await pg.mouse.move(c.x+c.width/2,c.y+c.height/2,{steps:10});await pg.mouse.up();await pg.waitForTimeout(400)}
const zones=()=>pg.$$eval('[data-zone]',e=>e.filter(z=>z.querySelector('[data-emp]')).map(z=>z.dataset.zone+': '+z.innerText.replace(/\n/g,' ')));
// every leave zone, including the first column and a neighbour of an occupied one
const types=await pg.$$eval('[data-zone^="leave:"]',e=>e.map(z=>z.dataset.zone));
const people=['L3-M','L4-M','L5-M','L1-P','L2-P','L3-P','L4-P','L5-P','CASE'];
let bad=[];
for(let i=0;i<people.length;i++){const t=types[i%types.length];await drag(`[data-pos=${people[i]}] [data-emp]`,`[data-zone="${t}"]`);
  const z=await zones();const ok=z.some(x=>x.startsWith(t+':'));if(!ok)bad.push([people[i],t,z.join(' / ')])}
console.log('drops checked:',people.length,'| misplaced:',JSON.stringify(bad));
console.log('errors:',JSON.stringify(errs));await b.close()})();
