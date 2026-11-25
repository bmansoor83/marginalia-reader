import type {ReaderProgress} from '../contracts';

type Place=Pick<ReaderProgress,'position'|'zoom'|'cfi'>;

/** A citation visit borrows the viewport, never the bookmark. Keep the origin
 * synchronously so EPUB relocation callbacks cannot race React's next render.
 * The view may attach opaque details (scroll, focus, panel) to the origin. */
export class ReadingSession<View extends Place> {
  private origin:View|null=null;
  private listeners=new Set<()=>void>();
  constructor(private readonly preview=false) {}
  currentVisit=()=>this.origin;
  subscribe=(notify:()=>void)=>{this.listeners.add(notify);return ()=>{this.listeners.delete(notify);};};
  private changed(){for(const notify of this.listeners)notify();}

  followCitation(position:number,through:number,capture:()=>View) {
    if(!Number.isSafeInteger(position)||position<1||position>through)return null;
    if(!this.origin){this.origin=capture();this.changed();}
    return {position,cfi:'',zoom:'text' as const};
  }
  returnFromCitation() {
    const origin=this.origin;
    if(origin){this.origin=null;this.changed();}
    return origin;
  }
  changeReadMark(requested:number,limit:number) {
    const restore=this.returnFromCitation();
    const cutoff=Math.max(0,Math.min(limit,requested));
    return {cutoff,restore};
  }
  /** Preferences can still be changed on a visit; position, CFI, zoom and mark cannot. */
  progressToSave(patch:Partial<ReaderProgress>):Partial<ReaderProgress> {
    return this.preview||this.origin ? {} : patch;
  }
}
