// Strict JSON member validation for generic model input and replay envelopes.
export function parseUnambiguousJson(text){
 const value=JSON.parse(text);
 // Once syntax is known to be valid, inspect member names before returning
 // the object: JSON.parse alone silently overwrites earlier members.
 const tokens=/("(?:[^"\\]|\\[\s\S])*")([\t\r\n ]*:)?|[{}\[\]]/g;
 const scopes=[];
 for(let match;(match=tokens.exec(text))!==null;){
  if(match[1]!==undefined){
   if(match[2]===undefined)continue;
   const key=JSON.parse(match[1]);
   const i=scopes.length-1;
   const keys=scopes[i]??(scopes[i]=new Set());
   if(keys.has(key))throw Error('Duplicate JSON member');
   keys.add(key);
  }else if(match[0]==='{'||match[0]==='[')scopes.push(null);
  else scopes.pop();
 }
 return value;
}
