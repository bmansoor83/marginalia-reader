import { approveReference, removeReference } from '@/lib/server/illustrations';
export const runtime='nodejs';
const headers={'cache-control':'private, no-store'};
type Params={params:Promise<{id:string}>};
const fail=(error:unknown)=>Response.json({error:error instanceof Error?error.message:'Invalid request'},{status:400,headers});
export async function POST(request:Request,{params}:Params) { try { const {id}=await params; const body=await request.json(); if(typeof body.illustrationId!=='string'||typeof body.label!=='string'||!Number.isSafeInteger(body.cutoff)) throw Error('Invalid request'); return Response.json({reference:approveReference(id,body.illustrationId,body.cutoff,body.label)},{headers}); } catch(e) {return fail(e);} }
export async function DELETE(request:Request,{params}:Params) { try { const {id}=await params; const body=await request.json(); if(typeof body.referenceId!=='string'||!Number.isSafeInteger(body.cutoff)) throw Error('Invalid request'); removeReference(id,body.referenceId,body.cutoff); return Response.json({ok:true},{headers}); } catch(e) {return fail(e);} }
