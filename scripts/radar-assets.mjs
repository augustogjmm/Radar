// Only client-facing files belong in Cloudflare Static Assets. Never copy the checkout itself.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const destination=path.join(root,'dist-radar');
await fs.mkdir(destination,{recursive:true});
for(const name of ['index.html','web-compat.js','runtime','styles','assets']){
 await fs.cp(path.join(root,name),path.join(destination,name),{recursive:true,errorOnExist:false});
}
console.log('Client assets ready: dist-radar');
