type Block = [x: number, y: number, z: number, width: number, depth: number, height: number, color: string];

function shade(color: string, factor: number) {
  return "#" + [1, 3, 5].map(start => Math.min(255, Math.round(parseInt(color.slice(start, start + 2), 16) * factor)).toString(16).padStart(2, "0")).join("");
}

function Cuboid({ block }: { block: Block }) {
  const [x,y,z,w,d,h,color] = block;
  const point = (a:number,b:number,c:number) => [(a-b)*10, (a+b)*5-c*10].join(",");
  const a=point(x,y,z+h), b=point(x+w,y,z+h), c=point(x+w,y+d,z+h), e=point(x,y+d,z+h);
  const bottomB=point(x+w,y,z), bottomC=point(x+w,y+d,z), bottomE=point(x,y+d,z);
  return <g strokeLinejoin="round" strokeWidth=".55">
    <polygon points={[a,b,c,e].join(" ")} fill={color} stroke={color}/>
    <polygon points={[b,bottomB,bottomC,c].join(" ")} fill={shade(color,.58)} stroke={shade(color,.58)}/>
    <polygon points={[e,c,bottomC,bottomE].join(" ")} fill={shade(color,.8)} stroke={shade(color,.8)}/>
  </g>;
}

export function RealmArt({ index }: { index: number }) {
  const blocks: Block[] = [];
  const grass=["#629993","#83ac70","#81799e","#6ca775","#b4a065"][index];
  for(let x=0;x<7;x++) for(let y=0;y<7;y++) {
    if((x===0 || x===6) && (y===0 || y===6)) continue;
    const depth=1+Math.min(x,y,6-x,6-y)*.5+((x*7+y*13)%5)*.14;
    blocks.push([x,y,-depth,1,1,depth,shade("#746858",.8+((x+y*3)%5)*.06)], [x,y,0,1,1,.45,shade(grass,.91+((x*2+y)%4)*.04)]);
  }
  const add=(...block:Block)=>blocks.push(block);
  if(index===0) {
    add(1,1,1,4,2.4,3.2,"#71ceec"); add(1.25,3.41,1.45,3.5,.15,2.1,"#163652");
    for(const x of [1.85,3.6]) add(x,3.58,2.3,.45,.12,.48,"#92fff1");
    add(2.45,3.58,1.8,.85,.12,.2,"#68d4e4"); add(2.8,2,4.2,.3,.3,.8,"#96e6fb");
    add(2.55,1.8,5,.8,.75,.5,"#88ffcf");
  } else if(index===1) {
    add(1,1,.45,4,3,2.8,"#e2ece3"); add(1,1,3.25,4,3,.35,"#57a89a");
    add(2.7,4.02,1.2,.65,.15,1.65,"#ec646b"); add(2.2,4.04,1.7,1.65,.15,.65,"#ec646b");
  } else if(index===2) {
    add(1.6,1.7,.45,3.4,2.3,2.6,"#bb8d64");
    for(const x of [1.9,4.1]) add(x,2.2,3.05,.6,1,1.45,"#99acbf");
    add(1.9,2.2,4.5,2.8,1,.55,"#daeafa"); add(3,4.05,1.35,.55,.15,.85,"#25314c");
  } else if(index===3) {
    for(const [x,y,h] of [[1,1,3],[3.4,1,4.4],[2.5,3.5,2.15]]) {
      add(x,y,.45,1.45,1.55,h,"#85adad");
      for(let floor=.85;floor<h;floor+=.85) add(x+.17,y+1.56,floor,1.1,.06,.28,"#c0f0db");
      add(x,y,h+.45,1.45,1.55,.2,"#79bf6c");
    }
  } else {
    for(const [x,y,h] of [[1,1,2.3],[3.5,1.8,3.3],[2,4,1.6]]) {
      for(let z=.45;z<h;z+=.65) add(x,y,z,1.55,1.55,.58,"#edbe61");
    }
  }
  return <svg className="realm-art" viewBox="-80 -49 160 135" aria-hidden="true">
    {blocks.map((block,i)=><Cuboid key={i} block={block}/>)}
  </svg>;
}

export function MemberAvatar({ position }: { position: number }) {
  const colors=["#749fef","#71b990","#b18bd9","#dbab70"];
  const blocks:Block[]=[[0,0,0,3,2,1.5,colors[(position-1)%4]??colors[0]],[.25,0,1.5,2.5,2,2.4,"#c79977"],[.2,-.05,3.4,2.6,2.1,.65,"#59483e"]];
  for(const x of [.75,1.95]) blocks.push([x,2.02,2.55,.38,.04,.32,"#353843"]);
  return <svg className="member-avatar" viewBox="-27 -48 66 78" aria-hidden="true">{blocks.map((block,i)=><Cuboid key={i} block={block}/>)}</svg>;
}
