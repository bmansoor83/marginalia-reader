// Export just the nine public-domain editions and their reading aids. No existing
// library metadata, account settings, reading positions, API receipts or secrets.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import JSZip from 'jszip';
import {createHash} from 'node:crypto';
import nextEnv from '@next/env';
import {importEpub} from '../src/lib/server/epub';
nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
const {getBook,getAnalysis,getPeoplePlaces,getConnections,saveBook,saveAnalysis,installReviewedStoryAids,deleteBook}=await import('../src/lib/server/storage');
const {exportDetail,checkDetail,installDetail}=await import('./gcse-detail-pack.mts');
const dir=path.join(process.env.EBOOK_DATA_DIR||'.data','gcse');fs.mkdirSync(dir,{recursive:true});
const args=process.argv.slice(2);const pack=args[1]||path.join(dir,'gcse-prepared-shelf.zip');
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
if(args[0]==='export'){
 const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));assert.equal(m.length,9);
 const zip=new JSZip();zip.file('manifest.json',JSON.stringify(m,null,2));
 for(const r of m){
  const b=getBook(r.id)!,a=getAnalysis(b.id),facts=getPeoplePlaces(b.id,b.revision),events=getConnections(b.id,b.revision);
  assert.equal(a.analysisThrough,b.paragraphCount);assert(events?.length&&facts?.length);
  const bytes=fs.readFileSync(path.join(dir,'editions',r.pg+'.epub'));assert.equal(hash(bytes),r.epubSha256);
  const detailed=exportDetail(b);checkDetail(b,detailed);
  zip.file(r.pg+'.epub',bytes);zip.file(r.pg+'.json',JSON.stringify({analysis:a,facts,events,detailed}));
 }
 const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});fs.writeFileSync(pack+'.tmp',bytes);fs.renameSync(pack+'.tmp',pack);console.log(pack,bytes.length,hash(bytes));
}else if(args[0]==='install'){
 const bundled=path.resolve(pack)===path.resolve('shelves/gcse/gcse-prepared-shelf.zip');
 if(bundled)assert.equal(fs.statSync(pack).size,11630683,'Unexpected bundled shelf size');
 const bytes=fs.readFileSync(pack);
 if(bundled)assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),'e58e888abbd2b5e40f44ac61c27fd78a5fad104d','Bundled shelf differs from its reviewed Git object');
 const zip=await JSZip.loadAsync(bytes,{checkCRC32:true});
 const m=JSON.parse(await zip.file('manifest.json')!.async('string'));
 assert.deepEqual(m.map((r:{pg:number})=>r.pg).sort((a:number,b:number)=>a-b),[36,43,46,84,550,1260,1342,1400,2097]);
 for(const r of m){
  assert.match(r.narrativeEdition,/^[a-f0-9]{64}$/);
  const epub=await zip.file(r.pg+'.epub')!.async('uint8array');assert.equal(hash(epub),r.epubSha256);
  const expected='gcse-'+r.pg+'-'+r.narrativeEdition.slice(0,12);assert.equal(r.id,expected);
  const payload=JSON.parse(await zip.file(r.pg+'.json')!.async('string'));
  if(getBook(expected)){
   const existing=getBook(expected)!;const a=getAnalysis(expected);
   if(a.analysisThrough===existing.paragraphCount&&a.readingPointRecaps&&getConnections(expected,existing.revision)?.length){installDetail(existing,payload.detailed??[]);console.log('Already installed:',r.title);continue;}
   if(existing.paragraphCount!==r.paragraphs||existing.revision!==0||a.claims.length||a.summaries.length||getPeoplePlaces(expected,existing.revision)!==undefined)throw Error('Existing edition has different or partially prepared aids: '+r.title);
  }
  const {book,sanitizedEpub}=await importEpub(epub);assert.equal(book.paragraphCount,r.paragraphs);assert.equal(book.chapterCount,r.chapters);assert.equal(book.title,r.title);book.id=expected;book.epubUrl='/api/books/'+expected+'/content';
  const {analysis,facts,events,detailed=[]}=payload;checkDetail(book,detailed);assert.equal(analysis.revision,book.revision);assert.equal(analysis.analysisThrough,book.paragraphCount);
  for(const a of [...analysis.summaries,...analysis.claims,...facts,...events])assert(a.evidence?.length&&a.availableThrough<=book.paragraphCount&&a.evidence.every((e:{position:number;quote:string})=>e.position<=a.availableThrough&&e.quote&&book.paragraphs[e.position-1]?.text.includes(e.quote)));
  const newBook=!getBook(book.id);if(newBook)saveBook(book,sanitizedEpub);
  try{installReviewedStoryAids(book.id,book.revision,1,book.paragraphCount,facts,events);saveAnalysis(book.id,analysis);installDetail(book,detailed);}catch(e){if(newBook)deleteBook(book.id);throw e;}
  console.log('Installed:',book.title);
 }
}else throw Error('Usage: node --import tsx scripts/pack-gcse-shelf.mts export|install [archive.zip]');
