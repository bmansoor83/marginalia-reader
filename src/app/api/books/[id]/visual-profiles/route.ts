import {changeVisualProfile,getVisualProfiles} from '@/lib/server/visual-profiles';
export const runtime='nodejs';
const headers={'cache-control':'private, no-store'};
type Params={params:Promise<{id:string}>};
const error=(e:unknown)=>Response.json({error:e instanceof Error?e.message:'Invalid request'},{status:400,headers});
export async function GET(request:Request,{params}:Params){try{const raw=new URL(request.url).searchParams.get('cutoff');if(raw===null||!/^\d+$/.test(raw))throw Error('cutoff is required');return Response.json(getVisualProfiles((await params).id,Number(raw)),{headers});}catch(e){return error(e);}}
export async function POST(request:Request,{params}:Params){try{const body=await request.json();return Response.json(changeVisualProfile((await params).id,body.cutoff,body),{headers});}catch(e){return error(e);}}
