// Strict JSON member validation for generic model input and replay envelopes.
export function parseUnambiguousJson(text){
 const value=JSON.parse(text);
 // Once syntax is known to be valid, inspect member names before returning
 // the object: JSON.parse alone silently overwrites earlier members.
 const tokens=/("(?:[^"\\]|\\[\s\S])*")([\t\r\n ]*:)?|[{}\[\]]/g;
 const scopes=[];
 for(let match;(match=tokens.exec(text))!==null;){
  if(match[1]!==undefined){
   const raw=match[1];
   // Unicode scalar strings are required by the Studio UTF-8 SOURCE path.
   // Only decode value tokens that may hide a literal or escaped surrogate.
   if(match[2]===undefined&&!/\\u[dD][89a-fA-F][0-9a-fA-F]{2}|[\uD800-\uDFFF]/u.test(raw))continue;
   const key=JSON.parse(raw);
   if(/[\uD800-\uDFFF]/u.test(key))throw Error('Unpaired Unicode surrogate');
   if(match[2]===undefined)continue;
   const i=scopes.length-1;
   const keys=scopes[i]??(scopes[i]=new Set());
   if(keys.has(key))throw Error('Duplicate JSON member');
   keys.add(key);
  }else if(match[0]==='{'||match[0]==='[')scopes.push(null);
  else scopes.pop();
 }
 return value;
}
