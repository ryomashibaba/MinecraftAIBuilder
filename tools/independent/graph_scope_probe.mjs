import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
if (!process.argv[2]) throw Error('Pass the candidate module directory');
const {resolveConnectionGraph}=await import(pathToFileURL(path.resolve(process.argv[2],'connection-graph.mjs')).href);
const rooms=[[5,4,5],[11,4,5],[5,4,11],[11,4,11]].map(p=>[p,[7,6,7],'wood','concrete','wood']);
const spaces=[{id:'road',at:[2,4,8]},{id:'a',room:0},{id:'b',room:1},{id:'c',room:2},{id:'d',room:3},{id:'garden',at:[20,4,14]}];
const link=(from,to,side)=>({from,to,portal:[side,50,3]});
const main=[link('road','a','-x'),link('a','b','+x'),link('b','d','+z'),link('d','garden','+x')];
const other=[link('a','c','+z'),link('c','d','+x')];
const graph={spaces,links:main,from:'road',to:'garden',width:1,envelope:[[0,0,0],[31,19,31]],material:'stone'};
const bounds={width:32,height:20,depth:32};
const base=resolveConnectionGraph(rooms,graph,bounds);
assert.deepEqual(base.spaceOrder,['road','a','b','d','garden']);
let reason;
try {resolveConnectionGraph(rooms,{...graph,links:[...main,...other]},bounds);}
catch(e){reason=e.message;}
assert.equal(reason,'GRAPH_AMBIGUOUS_PATH');
console.log(JSON.stringify({uniquePath:base.spaceOrder,alternativeRouteRejected:reason,scope:'graph resolution only; not compiled building'}));
