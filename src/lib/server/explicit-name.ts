import type {BookDetail,PeoplePlaceFact} from '../contracts';

const literal=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// A window-wide reviewer may have needed later lines to identify a speaker.
// Advance only a verified personal alias whose quoted sentence independently
// names the already-introduced speaker. Ambiguous attributions keep their date.
export function explicitName(book:BookDetail,fact:PeoplePlaceFact,knownNames:string[],after:number):PeoplePlaceFact|undefined {
  if(fact.role!=='alias'||fact.kind!=='person'||fact.evidence.length!==1||fact.visual||
     (fact.context&&(fact.context.time!=='current'||!['narrated','reported'].includes(fact.context.mode))))return;
  const [e]=fact.evidence;
  if(e.position<=after||e.position>=fact.availableThrough||!e.quote.trim()||
     !book.paragraphs[e.position-1]?.text.includes(e.quote))return;
  const name=literal(fact.name.trim());
  if(!name)return;
  for(const old of knownNames){
    const descriptor=literal(old.trim().replace(/^(the|a|an)\s+/i,''));
    if(!descriptor)continue;
    const who='(?:(?:the|a|an)\\s+)?'+descriptor;
    const boundary='(?:^|(?<=[.!?])\\s+)';
    const direct='[“"](?:My name is|My name[’\']s|I am|I[’\']m) '+name+'[,!.][”"]';
    const attribution='(?:said|told|called out|replied|answered|whispered)\\b';
    const grammar=new RegExp(boundary+'(?:'+direct+'\\s+'+who+'\\s+'+attribution+'|'+who+'\\s+(?:is called|is named)\\s+'+name+'(?=[.!?](?:\\s|$)))','iu');
    if(grammar.test(e.quote)){
      // Don't advance any accompanying generated prose or later annotations.
      return {entityId:fact.entityId,kind:'person',role:'alias',name:fact.name,text:'Name: '+fact.name+'.',availableThrough:e.position,evidence:[e]};
    }
  }
}
