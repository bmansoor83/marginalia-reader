import {createHash} from 'node:crypto';
import type {BookDetail,ConnectionEvent,PeoplePlaceFact} from '../contracts';

export const auditHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)??'undefined').digest('hex');
export const reviewFindingId=(book:string,chapter:string,end:number,item:string)=>'finding:'+createHash('sha256').update(book+chapter+end+item).digest('hex').slice(0,20);
export const reviewInputStep=(basis:number,end:number)=>`${basis}:${end}:review-input-v1`;
export type ReviewItem={id:string;fact:PeoplePlaceFact;event?:never}|{id:string;event:ConnectionEvent;fact?:never};
export type ReviewInput={source:{position:number;text:string;target:boolean}[];known:unknown[];proposedFacts:PeoplePlaceFact[];items:ReviewItem[]};
export function prefixFingerprint(book:BookDetail,through:number){
 return auditHash(book.paragraphs.filter(p=>p.position<=through).map(p=>({position:p.position,text:p.text})));
}

/** Private checkpoint only. Never attach this record to a PreparedWindow or API payload. */
export function captureReviewInput(book:BookDetail,chapterId:string,start:number,end:number,basis:number,basisKey:string,model:string,instructions:string,input:ReviewInput){
 return {format:'marginalia-review-input-v1' as const,bookId:book.id,revision:book.revision,
  editionFingerprint:(book as BookDetail&{editionFingerprint?:string}).editionFingerprint??null,
  chapterId,start,end,basis,basisKey,model,instructions,input,
  inputSha256:auditHash(input),sourcePrefixSha256:prefixFingerprint(book,end)};
}
export type CapturedReviewInput=ReturnType<typeof captureReviewInput>;
