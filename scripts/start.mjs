// `npm start`: runs the prediction journal server and the Angular dev server together.
// Extra arguments go to `ng serve` (e.g. `npm start -- --port 4300`). Ctrl+C stops both.
// If the journal can't start (say its port is already taken by another copy), the app keeps
// running and the journal falls back to the browser; only the app exiting ends `npm start`.
import { spawn } from 'node:child_process';

const journal = spawn(process.execPath, ['server/journal.mjs'], { stdio: 'inherit' });
// Ting reader: idles until switched on in the app and signed in with `npm run ting-login`.
const ting = spawn(process.execPath, ['server/ting.mjs'], { stdio: 'inherit' });
// One command string: on Windows npx needs a shell, and the arguments are the user's own.
const app = spawn(['npx ng serve', ...process.argv.slice(2)].join(' '), { stdio: 'inherit', shell: true });

journal.on('exit', (code) => {
  if (code) console.warn(`\nPrediction journal stopped (exit ${code}). The app keeps running; journaling falls back to the browser.\n`);
});
app.on('exit', (code) => {
  if (!journal.killed) journal.kill();
  if (!ting.killed) ting.kill();
  process.exitCode = code ?? 0;
});
const stop = () => {
  if (!journal.killed) journal.kill();
  if (!ting.killed) ting.kill();
  if (!app.killed) app.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
