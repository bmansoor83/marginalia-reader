import type {BookDetail, Summary} from '../contracts';

/** Fill the gap between prepared checkpoints with the reader's own source lines.
 * A chapter's ending, including names first disclosed there, stays behind the mark. */
export function readingPointRecaps(book:BookDetail, summaries:Summary[], cutoff:number):Summary[] {
  const point=book.paragraphs[cutoff-1];
  if(!point)return [];
  const chapter=book.chapters.find(c=>c.id===point.chapterId);
  const scene=book.scenes.find(s=>s.id===point.sceneId);
  if(!chapter||!scene)return [];
  const eligible=summaries.filter(s=>s.revision===book.revision&&s.end<=cutoff&&s.availableThrough<=s.end&&s.evidence.length&&s.evidence.every(e=>e.position>=s.start&&e.position<=s.end));
  const leaves=eligible.filter(s=>s.level==='paragraph'&&s.start===s.end);
  const latest=(list:Summary[])=>list.reduce<Summary|undefined>((prev,s)=>!prev||prev.end<s.end?s:prev,undefined);
  const completed=latest(eligible.filter(s=>s.level==='chapter'&&book.chapters.some(c=>c.start===s.start&&c.end===s.end)));
  const result:Summary[]=[];
  const add=(level:'scene'|'chapter'|'book',start:number,local:number)=>{
    if(eligible.some(s=>s.level===level&&s.start===start&&s.end===cutoff))return;
    const previous=latest(eligible.filter(s=>s.level===level&&s.start===start&&s.end<cutoff))
      ?? (level==='book'?completed:undefined);
    const candidates=leaves.filter(s=>s.start>=Math.max(local,(previous?.end??0)+1));
    const selected=candidates.length>2?[candidates[0],...candidates.slice(-2)]:candidates;
    const parts=previous?[previous.text]:[];
    if(selected.length)parts.push('From the pages you’ve read: '+selected.map(s=>s.text).join(' … '));
    if(!parts.length)return;
    const evidence=[...(previous?.evidence??[]),...selected.flatMap(s=>s.evidence)];
    result.push({id:'reading-point:'+level+':'+start+':'+cutoff,level,start,end:cutoff,availableThrough:cutoff,revision:book.revision,origin:'extract',text:parts.join('\n\n'),evidence});
  };
  if(cutoff<scene.end)add('scene',scene.start,scene.start);
  if(cutoff<chapter.end)add('chapter',chapter.start,chapter.start);
  if(cutoff<book.paragraphCount)add('book',1,chapter.start);
  return result;
}
