// Keep the native asset names and geometry identical to the web client.
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
process.chdir(import.meta.dirname);
const web = createRequire(new URL('../web/package.json',import.meta.url));
const icons = web('@hugeicons/core-free-icons');
const ui = '../web/src/components/ui/';
function write(name,svg) {
  writeFileSync('assets/orbit/'+name+'.svg','<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+svg.replaceAll('currentColor','black')+'</svg>\n');
}
for(const [,key,name] of readFileSync(ui+'Icon.tsx','utf8').matchAll(/makeIcon\((\w+), "(\w+)"\)/g)) {
  write(name,icons[key].map(([tag,attr])=>'<'+tag+' '+Object.entries(attr).filter(([a])=>a!=='key').map(([a,b])=>a.replace(/[A-Z]/g,l=>'-'+l.toLowerCase())+'="'+b+'"').join(' ')+'/>').join(''));
}
const glyphs=readFileSync(ui+'ViewIcons.tsx','utf8');
for(const [,name,d] of glyphs.matchAll(/export function ((?:List|Board|Calendar)Glyph)[^]*?<path d="([^"]+)"/g)){
  write(name,'<rect x="3" y="4" width="18" height="16" rx="4"/><path d="'+d+'"/>'+(name==='CalendarGlyph'?'<path stroke-width="2.4" d="M7.5 13h.01M12 13h.01M16.5 13h.01M7.5 16.5h.01M12 16.5h.01"/>':''));
}
