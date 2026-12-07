import { openDb } from './db';
import { buildApp } from './app';
import { MockHr } from './hr/mockHr';
import { syncFromHr } from './hr/sync';
import { seedDemoSkills, seedDemoTemplates, seedMaster } from './seed';

const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const db = openDb(process.env.DB_PATH ?? 'shift.db');
const hr = new MockHr(process.env.HR_DB_PATH ?? 'hr-mock.db');
seedMaster(db);
await syncFromHr(db, hr, todayLocal());
seedDemoSkills(db);
seedDemoTemplates(db);
const app = buildApp({ db, hr, today: todayLocal });
const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });
console.log(`shift server on :${port}`);
