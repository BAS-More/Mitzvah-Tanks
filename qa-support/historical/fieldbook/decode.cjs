const {Resvg}=require('@resvg/resvg-js');
const {PNG}=require('pngjs');
const decodeQR=require('jsqr');
function decode(svg){const png=new Resvg(svg,{fitTo:{mode:'width',value:520}}).render().asPng();const p=PNG.sync.read(png);return decodeQR(new Uint8ClampedArray(p.data),p.width,p.height)?.data||null}
module.exports=decode;
if(require.main===module){const vm=require('node:vm');const fs=require('node:fs');const assert=require('node:assert/strict');const test='https://example.invalid/fieldbook.html#visit=abcdefghijklmn0123456789abcdef';const context=vm.createContext({URL,TextEncoder,TextDecoder});vm.runInContext(fs.readFileSync(require('node:path').join(process.env.MT_APP_ROOT || process.cwd(), 'app/assets/qr.js'),'utf8'),context);const svg=context.qrImage(test);assert.equal(decode(svg),test);console.log('PASS bundled QR generator independently decoded after SVG rasterisation');}
