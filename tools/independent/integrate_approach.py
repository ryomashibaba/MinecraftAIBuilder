from pathlib import Path
root=Path(__file__).parent
p=root/'candidate/semantic-exit.mjs'
s=p.read_text(encoding='utf-8')
def change(a,b):
 global s
 assert s.count(a)==1,(a,s.count(a))
 s=s.replace(a,b)
change('admitReservation,paired=new Map()){','admitReservation,paired=new Map(),{approach=0}={}){')
change(' const stations=[],flex=[], used=new Set(), required=[];',' const stations=[],flex=[], used=new Set(), required=[];\n const extended=(p,axis,sign)=>{const q=[...p];q[axis]+=sign*approach;return q};')
change('  if(paired.has(index)){','  const inner=approach&&s[axis]>=approach+4?extended(inside,axis,-normal):inside;\n  const outer=approach&&outside.every((v,i)=>v>=envelope[0][i]&&v<=envelope[1][i])?extended(outside,axis,normal):outside;\n  if(paired.has(index)){')
change('    [inside,p].forEach(v=>push(v,0));','    [inner,inside,p].forEach(v=>push(v,0));')
change('    [p,inside].forEach(v=>push(v,0));','    [p,inside,inner].forEach(v=>push(v,0));')
change("  }else if(direction==='enter') [outside,p,inside].forEach(v=>push(v,0));\n  else [inside,p,outside].forEach(v=>push(v,0));","  }else if(direction==='enter') [outside,p,inside,inner].forEach(v=>push(v,0));\n  else [inner,inside,p,outside].forEach(v=>push(v,0));")
# Only add exterior extension in an additional variant, not when an anchor is already close.
# The inside extension is the actual defect observed. If no safe route, fail closed.
s=s.replace('  const outer=approach&&outside.every((v,i)=>v>=envelope[0][i]&&v<=envelope[1][i])?extended(outside,axis,normal):outside;\n','')
p.write_text(s,encoding='utf-8')
p=root/'candidate/connection-graph.mjs'
s=p.read_text(encoding='utf-8')
old=''' const result=resolveItinerary(rooms,apertures,{width,envelope,material,steps},bounds,
  (enforceShell||mixed||paired.size)?candidate=>keepAuthoredShell(rooms,physicalDoors,candidate):undefined,paired);
 return {...result,spaceOrder:[from,...path.map(e=>e.next)]};'''
new=''' const admission=(enforceShell||mixed||paired.size)?candidate=>keepAuthoredShell(rooms,physicalDoors,candidate):undefined;
 let result;
 try{result=resolveItinerary(rooms,apertures,{width,envelope,material,steps},bounds,admission,paired);}
 catch(e){
  // Keep successful existing designs byte-for-byte unchanged. A wider turn
  // must start further inside the room, not carve an undeclared wall.
  if(!enforceShell||width!==3||e.message!=='GRAPH_COURTYARD_UNDECLARED_SHELL_CUT')throw e;
  result=resolveItinerary(rooms,apertures,{width,envelope,material,steps},bounds,admission,paired,{approach:1});
 }
 return {...result,spaceOrder:[from,...path.map(e=>e.next)]};'''
assert s.count(old)==1
p.write_text(s.replace(old,new),encoding='utf-8')
print('STRAIGHT_APPROACH_FALLBACK')
