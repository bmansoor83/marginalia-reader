import {after} from 'next/server';
import {type NextRequest} from 'next/server';
import {ChapterBusy} from '@/lib/server/chapter-graph';
import {workflowBuilds,claimWorkflow,runWorkflow,pauseWorkflow} from '@/lib/server/chapter-workflow';
import {getBook} from '@/lib/server/storage';
import {TERRA_MODEL} from '@/lib/server/terra-extractor';
export const runtime='nodejs';
type Params={params:Promise<{id:string}>};
const missing=()=>Response.json({error:'Book not found'},{status:404});
export async function GET(_request:Request,{params}:Params){
 const book=getBook((await params).id);if(!book)return missing();
 return Response.json({builds:workflowBuilds(book),configured:!!process.env.OPENAI_API_KEY?.trim(),model:TERRA_MODEL},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request:NextRequest,{params}:Params){
 const book=getBook((await params).id);if(!book)return missing();
 if(!request.headers.get('content-type')?.startsWith('application/json'))return Response.json({error:'Expected a JSON chapter selection.'},{status:415});
 const body=await request.json().catch(()=>null);
 const chapter=book.chapters.find(c=>c.id===body?.chapterId);
 if(!chapter)return Response.json({error:'Choose a chapter in this book.'},{status:400});
 if(!process.env.OPENAI_API_KEY?.trim())return Response.json({error:'Set OPENAI_API_KEY on the reader server to build with Terra.'},{status:503});
 try{
  if(body?.action==='pause'){pauseWorkflow(book,chapter);return Response.json({build:workflowBuilds(book).find(j=>j.chapterId===chapter.id)});}
  const {build,token}=claimWorkflow(book,chapter);
  if(token)after(()=>runWorkflow(book,chapter,token));
  return Response.json({build},{status:build.state==='complete'?200:202});
 }catch(e){if(e instanceof ChapterBusy)return Response.json({error:e.message},{status:409});throw e;}
}
