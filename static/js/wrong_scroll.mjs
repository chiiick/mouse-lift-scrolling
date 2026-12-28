// Distance beyond the last edge at which any part of the target is visible.
// Count each overshoot's maximum once, rather than counting its return path.
export class WrongScrollTracker {
 constructor(targetTop,targetBottom,viewportHeight,startTop){
  this.low=targetTop-viewportHeight;this.high=targetBottom;
  this.approach=this.side(startTop);this.excursionSide=0;this.peak=0;this.distances=[];
 }
 get count(){return this.distances.length;}
 get total(){return this.distances.reduce((sum,value)=>sum+value,0);}
 side(top){return top<=this.low?-1:top>=this.high?1:0;}
 update(oldTop,top){
  const before=this.side(oldTop),after=this.side(top);
  if(this.excursionSide&&after!==this.excursionSide){this.excursionSide=0;this.peak=0;}
  if(!after){
   if(before)this.approach=before;
   return [...this.distances];
  }
  // A jump across the whole target also establishes its approach direction.
  if(before&&before!==after)this.approach=before;
  if(!before&&!this.approach)this.approach=-after;
  if(!this.excursionSide&&this.approach&&after!==this.approach){
   this.excursionSide=after;this.peak=0;this.distances.push(0);
  }
  if(this.excursionSide){
   const distance=after<0?this.low-top:top-this.high;
   if(distance>this.peak){this.peak=distance;this.distances[this.distances.length-1]=distance;}
  }
  return [...this.distances];
 }
}
