import { after } from 'next/server';
import { getEntityIllustrations, getIllustrations, runIllustration, startIllustration, SUBJECTS } from '@/lib/server/illustrations';
export const runtime='nodejs';
type Params={params:Promise<{id:string}>};
const headers={'cache-control':'private, no-store'};
const failure=(error:unknown)=>Response.json({error:error instanceof Error?error.message:'Invalid request'}, {status:error instanceof Error && error.message==='Book not found'?404:400,headers});
export async function GET(request:Request,{params}:Params) {
 try {
  const {id}=await params, q=new URL(request.url).searchParams,raw=q.get('cutoff'),page=q.get('pageId'),entity=q.get('entityId');
  if(raw===null||!/^\d+$/.test(raw)||Boolean(page)===Boolean(entity)) throw Error('Provide a pageId or entityId and cutoff.');
  return Response.json(entity?getEntityIllustrations(id,entity,Number(raw)):getIllustrations(id,page!,Number(raw),q.has('position')?Number(q.get('position')):undefined,q.get('locationProfileId')||undefined),{headers});
 } catch(error) {return failure(error);}
}
export async function POST(request:Request,{params}:Params) {
 try {
  const {id}=await params,body=await request.json();
  const entity=typeof body.entityId==='string'&&body.entityId.length?body.entityId:undefined;
  if((!entity&&typeof body.pageId!=='string')||(!entity&&!Number.isSafeInteger(body.position))||!Number.isSafeInteger(body.cutoff)||(body.regenerate!==undefined&&typeof body.regenerate!=='boolean')||(body.subject!==undefined&&!SUBJECTS.includes(body.subject))||(body.referenceId!==undefined&&typeof body.referenceId!=='string')||(body.locationProfileId!==undefined&&typeof body.locationProfileId!=='string')) throw Error('Invalid request');
  const result=startIllustration(id,body.pageId??'',body.position??0,body.cutoff,body.regenerate===true,body.subject??'scene',body.referenceId||undefined,entity,body.locationProfileId||undefined);
  if(result.started&&result.job&&result.brief&&result.revision!==undefined) {
   const {job,brief,revision,referenceId}=result;
   after(()=>runIllustration(id,revision,job,brief,undefined,referenceId));
  }
  return Response.json(entity?getEntityIllustrations(id,entity,body.cutoff):getIllustrations(id,body.pageId,body.cutoff,body.position,body.locationProfileId||undefined),{headers});
 } catch(error) {return failure(error);}
}
