import {getBook} from '@/lib/server/storage';
import {changeKnowledge,correctionView,CorrectionConflict} from '@/lib/server/knowledge-corrections';
export const runtime='nodejs';
type Params={params:Promise<{id:string}>};
export async function GET(request:Request,{params}:Params){const book=getBook((await params).id);if(!book)return Response.json({error:'Book not found'},{status:404});const n=Number(new URL(request.url).searchParams.get('cutoff'));const cutoff=Number.isSafeInteger(n)?Math.max(0,Math.min(n,book.progress.cutoff)):book.progress.cutoff;return Response.json(correctionView(book,cutoff),{headers:{'Cache-Control':'private, no-store'}});}
export async function POST(request:Request,{params}:Params){const book=getBook((await params).id);if(!book)return Response.json({error:'Book not found'},{status:404});try{const body=await request.json();return Response.json(changeKnowledge(book,body.cutoff,body.version,body.edit,body.undo));}catch(error){return Response.json({error:error instanceof Error?error.message:'Could not save correction'},{status:error instanceof CorrectionConflict?409:400});}}
