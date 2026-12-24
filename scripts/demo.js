// Starts the demonstration in its own database, never the real one.
import { startServer } from '../src/server/index.js';
import { seedDemo } from '../src/demo/seed.js';
const url = process.env.DEMO_DATABASE_URL;
if (!url) { console.error('Set DEMO_DATABASE_URL to an empty database used only for the demonstration.'); process.exit(1); }
if (url === process.env.DATABASE_URL) { console.error('DEMO_DATABASE_URL must be different from DATABASE_URL.'); process.exit(1); }
const s = await startServer({ PHOTO_STORAGE: 'database', INSECURE_HTTP: 'true', ...process.env, DATABASE_URL: url, DEMO: 'true', ADMIN_USERNAME: 'karan', ADMIN_NAME: 'Karan', ADMIN_PASSWORD: 'demo-password' });
if (!(await s.db.query('select 1 from purchase_orders limit 1')).length) { await seedDemo(s); console.log('Sample data added.'); }
console.log(`Demonstration on http://localhost:${s.port}\nAdministrator: karan / demo-password. Then use Settings > Devices to approve this device for PIN sign-in: Steve 1111, Maria 2222, Priya 3333.`);
