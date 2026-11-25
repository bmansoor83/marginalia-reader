import { updateImageFeedback } from '@/lib/server/illustrations';

export const runtime='nodejs';
export async function PATCH(request:Request,{params}:{params:Promise<{id:string;illustrationId:string}>}) {
 const {id,illustrationId}=await params;
 try{
  const {cutoff,action,note}=await request.json();
  if(!Number.isSafeInteger(cutoff)||!['hide','show','flag'].includes(action)||(action==='flag'&&typeof note!=='string'))throw Error('Invalid image feedback.');
  updateImageFeedback(id,illustrationId,cutoff,action,note);
  return new Response(null,{status:204});
 }catch(error){return Response.json({error:error instanceof Error?error.message:'Could not save image feedback.'},{status:400});}
}
