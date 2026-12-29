import { local } from './kit.mjs';
import { demoSession, serve } from './dashboard.mjs';

await local(async pic => {
  const { url, close } = await serve(await demoSession(pic, process.argv.includes('--interrupted')));
  console.log('Open ' + url + ' in your browser. Press Ctrl+C to discard the demo.');
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  await close();
});
